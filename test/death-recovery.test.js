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
test('an unarmed death on the Overworld return does not erase End equipment, including after restoring memory',()=>{
  const {client,reactor,o,advance}=fixture();
  client.state.dimension='minecraft:the_end';
  client.emit('death');
  advance(5000);
  reactor.react(o);
  client.state.dimension=dimension;
  client.state.position={x:65,y:65,z:71};
  client.emit('death');
  const memory=reactor.snapshot();
  assert.equal(memory.dimension,'minecraft:the_end');
  const revived=createDeathRecovery({client,clock:()=>8100,memory});
  assert.equal(revived.react(o).action,null);
  assert.equal(revived.react({...o,dimension:'minecraft:the_end'}).action.args.x,-13);
});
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
test('End recovery finishes retrieving armour and food before ordinary firing but never outranks dodging',()=>{
  const {client,reactor,o,fail}=fixture();
  o.dimension=client.state.dimension='minecraft:the_end';
  o.self.position=position;
  client.emit('death');
  o.inventory={'minecraft:bow':1,'minecraft:arrow':26};
  o.drops=['cobblestone','cooked_mutton','iron_chestplate'].map((name,i)=>({id:String(i),position:{...position,x:position.x+i},item:'minecraft:'+name}));
  for(const name of ['iron_chestplate','cooked_mutton']){
    const step=reactor.react(o);
    assert.equal(step.action.args.item,'minecraft:'+name);
    assert.ok(step.priority>100&&step.priority<600);
    fail();
  }
  assert.ok(reactor.react(o).priority<100);
});
test('injured recovery during a dragon fight skips debris while keeping a second loadout',()=>{
  const {client,reactor,o,advance}=fixture();
  o.dimension=client.state.dimension='minecraft:the_end';
  o.self.position=position;
  o.self.health=7;
  o.entities=[{name:'ender_dragon',health:18,position:{...position,x:20}}];
  client.emit('death');
  o.drops=[{id:'6',position,item:'minecraft:spider_eye'},{id:'7',position,item:'minecraft:bone'}];
  assert.equal(reactor.react(o).action,null);
  o.drops.push({id:'8',position,item:'minecraft:water_bucket'});
  assert.equal(reactor.react(o).action.args.item,'minecraft:water_bucket');
  o.drops.pop();
  advance(2000);
  client.state.position={...position,z:position.z+37};
  client.emit('death');
  assert.equal(reactor.react(o).action?.args.z,Math.floor(client.state.position.z));
});
test('long End recovery checks progress and changed loot between supported legs',()=>{
  const {client,reactor,o}=fixture();
  o.dimension=client.state.dimension='minecraft:the_end';
  client.state.position={x:1.5,y:64,z:.5};
  client.emit('death');
  const stone={name:'end_stone',boundingBox:'block'},air={name:'air',boundingBox:'empty',shapes:[]};
  client.world={blockAt:p=>p.y===63?stone:air};
  o.self.position={x:94.5,y:64,z:.5};
  const first=reactor.react(o).action;
  assert.equal(first.skill,'navigate');
  assert.ok(first.args.x>=74&&first.args.x<94);
  assert.equal(first.args.range,0);
  assert.equal(first.args.bridge,false);
  assert.equal(first.args.excavate,false);
  assert.equal(first.args.sprintJump,false);
  o.self.position={x:first.args.x+.5,y:64,z:.5};
  assert.ok(reactor.react(o).action.args.x<first.args.x);
  assert.deepEqual(reactor.snapshot().position,client.state.position);
  o.self.position={x:8.5,y:64,z:.5};
  o.drops=[{id:'4',position:client.state.position,item:'minecraft:water_bucket'}];
  assert.equal(reactor.react(o).action.skill,'collect');
});
test('an End return can reach a distant second loadout before ordinary perch staging',()=>{
  const {client,reactor,o,advance}=fixture();
  o.dimension=client.state.dimension='minecraft:the_end';
  o.self.position=position;
  o.self.health=18;
  client.emit('death');
  advance(1000);
  const other={...position,x:position.x-54};
  client.state.position=other;
  client.emit('death');
  o.drops=['cobblestone','stone_axe','water_bucket','chicken'].map((name,i)=>
    ({id:String(i),position:{...position,x:position.x+i},item:'minecraft:'+name}));
  for(const name of ['water_bucket','stone_axe','chicken']){
    const step=reactor.react(o);
    assert.equal(step.action.args.item,'minecraft:'+name);
    assert.ok(step.priority>110&&step.priority<600);
    o.drops=o.drops.filter(d=>d.item!==step.action.args.item);
  }
  const go=reactor.react(o);
  assert.equal(go.action.skill,'navigate');
  assert.equal(go.action.args.x,Math.floor(other.x));
  assert.ok(go.priority>110&&go.priority<600);
  assert.equal(reactor.snapshot().pending,undefined);
});
test('a pickup on a slope can finish just outside the empty-site radius while the second armour pile is visible',()=>{
  const {client,reactor,o,advance}=fixture();
  o.dimension=client.state.dimension='minecraft:the_end';
  o.self.position={...position,x:position.x+5,y:position.y-4};
  client.emit('death');
  advance(2000);
  const other={...position,z:position.z+50};
  client.state.position=other;client.emit('death');
  o.drops=[{id:'8',position,item:'minecraft:gravel'},{id:'9',position:other,item:'minecraft:iron_helmet'}];
  const next=reactor.react(o);
  assert.equal(next.action.skill,'navigate');
  assert.equal(next.action.args.z,Math.floor(other.z));
  assert.ok(next.priority>110);
});
test('a lost armour pile observed in the solo End can be recovered between two known death sites',()=>{
  const {client,reactor,o,advance}=fixture();
  o.dimension=client.state.dimension='minecraft:the_end';
  o.self.position=position;
  o.equipment={head:null,chest:null,legs:null,feet:null};
  client.emit('death');
  advance(2000);
  const other={...position,z:position.z+50};
  client.state.position=other;client.emit('death');
  const gear={...position,x:position.x+42};
  o.drops=[{id:'8',position,item:'minecraft:gravel'},{id:'9',position:other,item:'minecraft:iron_sword'},
    {id:'10',position:gear,item:'minecraft:iron_chestplate'},{id:'11',position:gear,item:'minecraft:iron_leggings'}];
  const next=reactor.react(o);
  assert.equal(next.action.skill,'navigate');
  assert.equal(next.action.args.x,Math.floor(gear.x));
  assert.ok(next.priority>110);
  o.self.position=gear;
  assert.equal(reactor.react(o).action.args.item,'minecraft:iron_chestplate');
  assert.notEqual(reactor.react({...o,entities:[{kind:'player',position}]}).action?.args.item,'minecraft:iron_chestplate');
  assert.equal(reactor.snapshot().pending.position.z,other.z);
});
test('after an armour detour the next confirmed bucket outranks remote debris and waiting',()=>{
  const {client,reactor,o,advance}=fixture();
  o.dimension=client.state.dimension='minecraft:the_end';
  o.self.position={...position,x:position.x+53};
  client.emit('death');advance(2000);
  const other={...position,z:position.z+37};
  client.state.position=other;client.emit('death');
  o.drops=[{id:'8',position,item:'minecraft:gravel'},{id:'9',position:other,item:'minecraft:water_bucket'}];
  const next=reactor.react(o);
  assert.equal(next.action.skill,'navigate');
  assert.equal(next.action.args.z,Math.floor(other.z));
  assert.ok(next.priority>110);
  assert.deepEqual(reactor.snapshot().position,other);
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
test('both End sites retain their own return window after an extended Overworld trip',()=>{
  const {client,reactor,o,advance}=fixture();
  client.state.dimension='minecraft:the_end';
  client.emit('death');
  const other={...position,x:position.x-49};
  advance(5000);client.state.position=other;client.emit('death');
  advance(2000);reactor.react(o);
  advance(400000);reactor.react(o);
  const memory=reactor.snapshot();
  assert.equal(memory.pending?.crossDimension,true);
  assert.equal(memory.pending.outsideAt,memory.outsideAt);
  const resumed=createDeathRecovery({client,memory,clock:()=>475000});
  const back={...o,dimension:client.state.dimension,self:{...o.self,position},drops:[{id:'42',position,item:'minecraft:dirt'}]};
  assert.equal(resumed.react(back).action?.args.x,Math.floor(other.x));
  assert.equal(resumed.snapshot().at,6000);
  assert.equal(createDeathRecovery({client,memory,clock:()=>1840000}).react(back).action,null);
});
test('a cross-dimension recovery allows a bounded search in a previously unloaded world',()=>{
  const {client,reactor,o,advance}=fixture();
  client.state.dimension='minecraft:the_nether';
  client.emit('death');
  assert.equal(reactor.react(o).action,null);
  advance(310000);
  assert.equal(reactor.react(o).action,null);
  const resume=createDeathRecovery({client,memory:reactor.snapshot(),clock:()=>315000});
  const back={...o,dimension:client.state.dimension};
  assert.equal(resume.react(back).action?.skill,'navigate');
  const expired=createDeathRecovery({client,memory:resume.snapshot(),clock:()=>700000});
  assert.equal(expired.react(back).action,null);
  assert.equal(expired.snapshot(),null);
});
test('cross-world return retains an older site through a long trip and a second death, with an absolute expiry',()=>{
  const {client,reactor,o,advance}=fixture();
  client.state.dimension='minecraft:the_end';
  client.emit('death');
  reactor.react(o);
  advance(525000);
  reactor.react(o);
  advance(131000);
  const back={...o,dimension:client.state.dimension};
  assert.equal(reactor.react(back).action?.skill,'navigate');
  client.state.position={x:51,y:61,z:-11};
  client.emit('death');
  assert.deepEqual(reactor.snapshot().position,position);
  assert.deepEqual(reactor.snapshot().pending.position,client.state.position);
  const resume=createDeathRecovery({client,memory:reactor.snapshot(),clock:()=>670000});
  assert.deepEqual(resume.snapshot().position,position);
  assert.equal(resume.react(back).action.args.x,Math.floor(position.x));
  advance(1200000);
  reactor.react(o);
  assert.equal(reactor.snapshot(),null);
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
