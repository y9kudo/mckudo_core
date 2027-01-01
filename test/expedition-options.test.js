import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {EventEmitter} from 'node:events';

const example=fileURLToPath(new URL('../examples/expedition.js',import.meta.url));
const check=(...flags)=>JSON.parse(execFileSync(process.execPath,[example,'--check',...flags],{encoding:'utf8'}));

test('the expedition dry run reports the two opt-in resource policies without connecting',()=>{
  const ordinary=check('--active-portal');
  assert.equal(ordinary.coolLava,false);
  assert.equal(ordinary.recoverSmelting,false);
  assert.equal(ordinary.recoverDrops,false);
  assert.equal(ordinary.maxRespawns,0);
  assert.ok(!ordinary.stages.includes('enter-nether'));
  const supplied=check('--active-portal','--visit-nether','--cool-lava','--recover-smelting');
  assert.equal(supplied.coolLava,true);
  assert.equal(supplied.recoverSmelting,true);
  assert.ok(supplied.stages.indexOf('enter-nether')>0);
  assert.ok(supplied.stages.indexOf('return-overworld')<supplied.stages.indexOf('enter-end'));
  assert.equal(supplied.stages.at(-1),'defeat-dragon');
});

test('the co-op example accepts one explicit player and supports an immediate invitation',()=>{
  assert.equal(check().companion,false);
  assert.deepEqual(check('--coop=Alex').companion,{player:'Alex',start:'solo'});
  assert.deepEqual(check('--coop=Alex','--follow').companion,{player:'Alex',start:'follow'});
  for(const flags of [['--follow'],['--coop='],['--coop=bad name'],['--coop=Alex','--coop=Steve']])
    assert.throws(()=>execFileSync(process.execPath,[example,'--check',...flags],{stdio:'pipe'}),/--coop/);
});

test('recovery in the example is opt-in and bounded before a server connection',()=>{
  const attempt=check('--active-portal','--local-world','--recover-drops');
  assert.equal(attempt.recoverDrops,true);
  assert.equal(attempt.maxRespawns,5);
  assert.equal(check('--recover-drops=2').maxRespawns,2);
  for(const arg of ['--recover-drops=-1','--recover-drops=0','--recover-drops=2.5','--recover-drops=NaN'])
    assert.throws(()=>execFileSync(process.execPath,[example,'--check',arg],{stdio:'pipe'}),/recover-drops/);
});

test('a stalled world transition has a deadline and releases session listeners',async()=>{
  const {runSession}=await import('../examples/expedition-session.js');
  const brain=new EventEmitter(),client=new EventEmitter(),stop=new AbortController();
  client.state={status:'connecting'};
  client.connectionAbort=new AbortController();
  client.waitFor=async(check,{event,signal,timeoutMs})=>{
    assert.equal(event,'session');
    assert.equal(check(),false);
    assert.ok(timeoutMs>0&&timeoutMs<=30000);
    assert.equal(signal.aborted,false);
    throw new Error('World transition timed out');
  };
  await assert.rejects(runSession({client,expedition:{brain},signal:stop.signal,report:{},
    wait:async()=>assert.fail('Unbounded polling'),save:async()=>{}}),/World transition timed out/);
  assert.equal(client.listenerCount('death'),0);
  assert.equal(brain.listenerCount('action:finish'),0);
});
test('a real death signal is distinct from disconnect, completion and the user stopping',async()=>{
  const {runSession}=await import('../examples/expedition-session.js');
  async function simulate(outcomes,maxRespawns){
    const brain=new EventEmitter(),client=new EventEmitter(),stop=new AbortController();
    const waits=[],report={},ready=()=>{
      client.state={status:'ready',health:20};
      client.connectionAbort=new AbortController();
    };
    ready();
    let ticks=0,complete=false,calls=0;
    client.respawn=async({signal})=>{assert.equal(signal,stop.signal);calls++;ready();};
    brain.tick=async()=>{
      const next=outcomes[ticks++];assert.ok(next,'unexpected extra tick');
      if(next==='stop')stop.abort();
      if(next==='win')complete=true;
      if(next==='interrupt')brain.emit('action:finish',{outcome:'cancelled',detail:'Interruption: Avoid a cloud.'});
      if(next==='death'){client.state.status='dead';client.state.health=0;client.connectionAbort.abort();client.emit('death');}
      if(next==='disconnect'){client.state.status='closed';client.connectionAbort.abort();}
    };
    const expedition={brain,controller:{snapshot:()=>({status:complete?'completed':'running'})},
      snapshot:()=>({progress:{goalConfirmed:complete}})};
    await runSession({client,expedition,report,signal:stop.signal,maxRespawns,save:async()=>{},wait:async n=>waits.push(n)});
    assert.equal(client.listenerCount('death'),0);
    assert.equal(brain.listenerCount('action:finish'),0);
    return {calls,report,ticks,waits};
  }
  const pass=await simulate(['interrupt','death','win'],1);
  assert.equal(pass.calls,1);assert.equal(pass.report.deaths,1);assert.equal(pass.report.respawns,1);
  assert.equal(pass.report.goalAchieved,true);assert.equal(pass.waits[0],0);
  const limited=await simulate(['death','death'],1);
  assert.equal(limited.calls,1);assert.equal(limited.report.deaths,2);assert.ok(!limited.report.goalAchieved);
  assert.equal((await simulate(['death'],0)).calls,0);
  assert.equal((await simulate(['disconnect'],2)).calls,0);
  assert.equal((await simulate(['stop'],2)).calls,0);
});
