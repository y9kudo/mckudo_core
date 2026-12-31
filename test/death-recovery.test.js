import assert from 'node:assert/strict';
import test from 'node:test';
import {EventEmitter} from 'node:events';
import {createDeathRecovery} from '../src/death-recovery.js';
import {createEndExpedition} from '../overmindmc.js';
import {createOMConnect} from '../omconnect/index.js';

const dimension='minecraft:overworld',position={x:-12.5,y:64,z:6.3};
function fixture(){
  const client=Object.assign(new EventEmitter(),{state:{dimension,position}});
  const core=new EventEmitter();
  let now=1000;
  const reactor=createDeathRecovery({client,clock:()=>now});
  const detach=reactor.attach(core);
  const o={dimension,self:{health:20,position:{x:4,y:65,z:10},onGround:true,freeInventorySlots:3}};
  const fail=()=>{
    const {action}=reactor.react(o);
    core.emit('action:start',{id:reactor.id,action});
    core.emit('action:finish',{rule:reactor.id,outcome:'failure'});
  };
  return {o,reactor,client,core,detach,fail,advance:ms=>{now+=ms;}};
}
test('the expedition records real client deaths and drops the listener on stop',async()=>{
  const client=createOMConnect();
  const original=client.listenerCount('death');
  const expedition=createEndExpedition({client,worldId:'recovery-integration',recoverDrops:true,clock:()=>12345});
  try{
    Object.assign(client.state,{position,dimension});
    client.emit('death');
    assert.deepEqual(expedition.deathMemory(),{position,dimension,at:12345});
  }finally{await expedition.brain.stop();await client.close();}
  assert.equal(client.listenerCount('death'),original);
});
test('death memory requests a supported return only in the matching dimension',()=>{
  const {client,reactor,o,detach}=fixture();
  assert.equal(reactor.react(o).action,null);
  client.emit('death');
  const memo=reactor.snapshot();
  assert.deepEqual(memo,{position,dimension,at:1000});
  memo.position.x=80;
  assert.equal(reactor.snapshot().position.x,position.x);
  assert.equal(reactor.react({...o,dimension:'minecraft:the_end'}).action,null);
  assert.equal(reactor.react({...o,self:{...o.self,health:1}}).action,null);
  assert.equal(reactor.react({...o,self:{...o.self,health:7},entities:[{hostile:true,position:o.self.position}]}).action,null);
  assert.equal(reactor.react({...o,self:{...o.self,freeInventorySlots:0}}).action,null);
  assert.deepEqual(reactor.react(o).action,{skill:'navigate',args:{
    x:-13,y:64,z:6,range:2,bridge:false,excavate:false,sprintJump:false,maxDrop:3}});
  detach();
  assert.equal(client.listenerCount('death'),0);
});
test('recovery prefers key supplies, cools down failed pickups and clears an empty site',()=>{
  const {client,reactor,o,fail,advance}=fixture();
  client.emit('death');o.self.position=position;
  o.drops=['dirt','iron_leggings','obsidian'].map((name,i)=>({id:String(i),position,item:'minecraft:'+name}));
  assert.equal(reactor.react(o).action.args.item,'minecraft:obsidian');
  fail();
  assert.equal(reactor.react(o).action.args.item,'minecraft:iron_leggings');
  advance(4100);
  assert.equal(reactor.react(o).action.args.item,'minecraft:obsidian');
  o.drops=[];
  assert.equal(reactor.react(o).action,null);
  advance(3100);o.self.position={x:5,y:70,z:10};
  assert.equal(reactor.react(o).action,null);
  assert.equal(reactor.snapshot(),null);
});
test('a second death keeps the older site until expiry and can resume both positions',()=>{
  const {client,reactor,advance}=fixture();
  client.emit('death');
  advance(80000);
  const second={x:-54,y:65,z:-19};
  client.state.position=second;
  client.emit('death');
  const snapshot=reactor.snapshot();
  assert.deepEqual(snapshot.position,position);
  assert.deepEqual(snapshot.pending.position,second);
  const restored=createDeathRecovery({client,clock:()=>280000,memory:snapshot});
  const step=restored.react({dimension,self:{health:18,position}});
  assert.equal(step.action.args.x,second.x);
  assert.equal(restored.snapshot().pending,undefined);
});
test('retries, travel distance, stale checkpoints and time reversals are bounded',()=>{
  const {reactor,client,o,fail}=fixture();
  client.emit('death');
  for(let i=0;i<8;i++)fail();
  assert.equal(reactor.react(o).action,null);
  for(const now of [999,277000]){
    const revived=createDeathRecovery({client,memory:{position,dimension,at:1000},clock:()=>now});
    assert.equal(revived.react(o).action,null);
    assert.equal(revived.snapshot(),null);
  }
  client.emit('death');
  o.self.position={x:500,y:64,z:6};
  assert.equal(reactor.react(o).action,null);
});
