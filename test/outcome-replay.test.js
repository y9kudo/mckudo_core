import test from 'node:test';
import assert from 'node:assert/strict';
import {benchmarkReplay} from '../scripts/replay-benchmark.js';
import {learnOutcome,replayDistance} from '../src/learning/outcome-replay.js';
import {createNeuralNavigator} from '../src/neural-navigation.js';
import {createNeuralPlanner} from '../src/neural-planning.js';

test('rare adverse transitions survive many ordinary actions, then respond to counterevidence',()=>{
  const {retained,recovered,updates}=benchmarkReplay();
  assert.ok(retained.drop>.95&&retained.dig>.95);
  assert.ok(retained.craft<.05&&retained.walk<.05);
  assert.ok(recovered.drop<.05&&recovered.dig<.05);
  assert.deepEqual(updates,[11712,8982]);
});

test('bounded replay retains damage but does not train missing damage labels as failures',()=>{
  const replay=[];
  const sample=(x,value,valid=true)=>({x:[x],y:[0,.2,value],mask:[true,true,valid]});
  for(let i=1;i<=50;i++){
    const list=[],s=i===1?sample(1,1,false):i===21?sample(.5,.3):sample(0,0);
    learnOutcome(replay,s,i,32,8,e=>list.push(e));
    assert.equal(list[0],s);
    assert.equal(list.length,1+Math.min(i,8));
    assert.equal(new Set(list.slice(1)).size,list.length-1);
  }
  assert.equal(replay.length,32);
  assert.ok(replay.some(s=>s.x[0]===.5));
  assert.ok(!replay.some(s=>s.x[0]===1));
  for(let i=51;i<350;i++)learnOutcome(replay,sample(0,0),i,32,8,()=>{});
  assert.ok(replay.every(s=>s.x[0]===0));
  assert.equal(replayDistance([], [0]),1);
  assert.equal(replayDistance([{x:[1]},...Array.from({length:96},()=>sample(0,0))],[1]),0);
});

test('resuming training uses the same replay order and never duplicates recorded episode IDs',()=>{
  const options={worldId:'only-this-world',clock:()=>5};
  const nav=createNeuralNavigator(options),planner=createNeuralPlanner(options);
  const step={from:{x:0,y:64,z:0},to:{x:1,y:64,z:0},kind:'walk',dimension:'minecraft:overworld',health:20,food:20};
  const context={loaded:true,signature:'b',slipperiness:.6,speed:1,headroom:2,fallHeight:0,hazards:0,hostiles:0,historyFailureRate:0,historyConfidence:0,water:false,lava:false,slow:false};
  const before={dimension:step.dimension,self:{...step,position:step.from},inventory:{}};
  const record=(n,p,i)=>{
    const id='sequence:'+i,outcome=i%5?'success':'failure';
    const a=n.record({...step,id,outcome,durationMs:100+i,healthAfter:i%3?20:17,context});
    const b=p.record({before,after:before,action:{skill:'craft',args:{item:'minecraft:stick'}},outcome,verified:true,episodeId:id});
    return [a,b];
  };
  for(let i=0;i<37;i++)record(nav,planner,i);
  const n=createNeuralNavigator({...options,memory:nav.export()});
  const p=createNeuralPlanner({...options,memory:planner.export()});
  assert.deepEqual(record(n,p,34),[false,false]);
  for(let i=37;i<80;i++){
    record(n,p,i);
    record(nav,planner,i);
  }
  assert.deepEqual(n.export(),nav.export());
  assert.deepEqual(p.export(),planner.export());
  const prior=n.export();
  delete prior.episodeHashes;
  assert.doesNotThrow(()=>createNeuralNavigator({...options,memory:prior}));
  assert.throws(()=>createNeuralNavigator({...options,memory:{...prior,episodeHashes:['bad']}}),/episode/);
});
