import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import minecraftData from 'minecraft-data';
import {createScenario, createCampaignJournal, fullExpeditionScenario, validateScenario,
  catalogFromMinecraftData, assessExpeditionRelease} from '../overmindmc.js';
import {enterPortal} from '../packages/omconnect/src/portals.js';

const end='minecraft:the_end', home='minecraft:overworld';
const position={x:1,y:64,z:0};
const dragonDeath={confirmed:true,ownDamageConfirmed:true,at:100};
const exitPortal={confirmed:true,from:end,dimension:home,evidence:'jump-credits-overworld',position,at:200};
const scenario={schemaVersion:1,name:'Return after victory',steps:fullExpeditionScenario({returnHome:true}).steps.slice(-2)};
const catalog=catalogFromMinecraftData(minecraftData('1.21.1'));
const completed=scenario.steps.map(s=>s.id);
const world={sampledBlocks:[{name:'minecraft:end_portal',position}]};
const self={health:20,position:{x:.5,y:65,z:.5}};
const air={name:'air'}, stone={name:'bedrock',boundingBox:'block',shapes:[[0,0,0,1,1,1]]};
const getBlock=p=>p.y>64?air:p.x===1&&p.z===0?{name:'end_portal'}:stone;

test('round trip is opt-in for existing callers and targets a live End fountain',()=>{
  assert.equal(fullExpeditionScenario().steps.at(-1).type,'dragon');
  assert.equal(validateScenario(fullExpeditionScenario({returnHome:true})).steps.at(-1).id,'exit-end');
  const controller=createScenario({scenario,catalog,getBlock});
  const react=(dimension,endgame)=>controller.reactor.react({self,world,inventory:{},dimension,endgame,entities:[]});
  assert.equal(react(end,{dragonDeath:{...dragonDeath,ownDamageConfirmed:false}}).action,null);
  assert.deepEqual(react(end,{dragonDeath}).action,{skill:'enterPortal',args:{...position,dimension:home}});
  react(home,{dragonDeath});
  assert.equal(controller.snapshot().status,'blocked');
  react(home,{dragonDeath,exitPortal});
  assert.equal(controller.snapshot().status,'completed');
});
test('campaign journal and review require ordered evidence and a live return',()=>{
  const journal=createCampaignJournal({objective:'exit-end'});
  const check=(proof,health=20)=>{
    const state={status:'completed',current:null,completed};
    const endgame={dragonDeath,exitPortal:proof}, final={health,dimension:home};
    const progress=journal.observe({scenario:state,self:final,endgame});
    const result=assessExpeditionRelease({full:true,goalAchieved:true,expedition:{scenario:state},final,endgame},scenario);
    assert.equal(progress.goalConfirmed,result.checks.exitPortal);
    return progress.goalConfirmed;
  };
  assert.equal(check(undefined),false);
  assert.equal(check({...exitPortal,at:99}),false);
  assert.equal(check({...exitPortal,evidence:'respawn'}),false);
  assert.equal(check(exitPortal,0),false);
  assert.equal(check(exitPortal),true);
});
function fixture(){
  const c=Object.assign(new EventEmitter(),{
    state:{...self,dimension:end,status:'ready',onGround:true},endgame:{dragonDeath},
    world:{blockAt:getBlock},lookAt(){},stopMovement(){this.control={};},
    write(name,packet){assert.equal(name,'client_command');assert.equal(packet.actionId,0);this.state.dimension=home;}
  });
  const run=signal=>enterPortal(c,{...position,dimension:home},signal,{run:async()=>{}});
  return {c,run};
}
test('jump, win event, acknowledgement and live Overworld form one exit proof',async()=>{
  const {c,run}=fixture();
  const result=run(AbortSignal.timeout(3000));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(c.control.jump,true);
  c.state.position={...self.position,y:65.42};c.state.onGround=false;
  await new Promise(resolve=>setTimeout(resolve,80));
  c.emit('endCredits');
  assert.equal((await result).dimension,home);
  assert.equal(c.endgame.exitPortal.evidence,exitPortal.evidence);
  assert.equal(c.listenerCount('endCredits'),0);
  assert.equal(c.dimensionRequested,null);
});
test('an unrelated dimension change cannot stand in for the final jump',async()=>{
  const {c,run}=fixture();
  const result=run(AbortSignal.timeout(3000));
  await new Promise(resolve=>setImmediate(resolve));
  c.state.dimension=home;
  await assert.rejects(result,/Unverified End return/);
  assert.equal(c.listenerCount('endCredits'),0);assert.equal(c.endgame.exitPortal,undefined);
});
test('a cancelled portal approach releases its event handler and never requests respawn',async()=>{
  const {c,run}=fixture(), stop=new AbortController();
  const result=run(stop.signal);
  await new Promise(resolve=>setImmediate(resolve));
  stop.abort();
  await assert.rejects(result,{name:'AbortError'});
  c.emit('endCredits');
  assert.equal(c.state.dimension,end);
  assert.equal(c.listenerCount('endCredits'),0);
});
