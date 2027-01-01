import test from 'node:test';
import assert from 'node:assert/strict';
import {createDragonPolicy,dragonExpeditionScenario,validateScenario} from '../overmindmc.js';
import {createOMConnect,perchedDragonHead} from '../omconnect/index.js';
import {createPerchPosition} from '../src/perch-position.js';
import {createEndSafetyReactor} from '../src/endgame.js';
import {createLootReactor} from '../src/survival-brain.js';
import {dragonDodgeDirection} from '../packages/omconnect/src/dragon-evasion.js';
const air={name:'air',shapes:[],boundingBox:'empty'},stone={name:'end_stone',shapes:[[0,0,0,1,1,1]],boundingBox:'block'};
function setup(){const c=createOMConnect();c.state.position={x:.5,y:64,z:.5};c.world.blockAt=p=>p.y<64?stone:air;c.inventory.items=()=>[];const policy=createDragonPolicy({client:c});const o={dimension:'minecraft:the_end',self:{position:c.state.position,health:20},inventory:{'minecraft:bow':1,'minecraft:arrow':64},entities:[]};return {c,policy,o};}
test('full objective contains supplies before entering the Nether and an explicit dragon goal',()=>{
  const s=validateScenario(dragonExpeditionScenario());assert.equal(s.steps.at(-1).type,'dragon');assert.ok(s.steps.findIndex(s=>s.id==='dragon-supplies')<s.steps.findIndex(s=>s.id==='enter-nether'));
});
test('native policy shoots an unobstructed high crystal and retreats from nearby explosions',()=>{
  const {policy,o}=setup();o.entities=[{id:'1',name:'end_crystal',position:{x:30,y:84,z:0},velocity:{x:0,y:0,z:0}}];
  assert.equal(policy.react(o).action.skill,'shoot');o.entities[0].position={x:4,y:64,z:0};assert.equal(policy.react(o).action.skill,'evade');
});
test('dragon absence, landing and death are distinct observations',()=>{
  const {policy,o}=setup();assert.equal(policy.react(o).action,null);
  const unseen=policy.react({...o,inventory:{}});
  assert.equal(unseen.action,null);
  assert.match(unseen.reason,/not observed|isn't observed|no dragon/i);
  o.entities=[{id:'4',name:'ender_dragon',position:{x:20,y:65,z:0},velocity:{x:0,y:0,z:0},yaw:90,pitch:0,phase:5}];assert.equal(policy.react(o).action.skill,'wait');
  o.endgame={dragonDeath:{confirmed:true}};assert.equal(policy.react(o),null);
});
test('perched dragon head gets a ground approach and a dedicated melee action',()=>{
  const {c,policy,o}=setup(),dragon={id:'4',name:'ender_dragon',position:{x:20,y:65,z:0},velocity:{x:0,y:0,z:0},yaw:90,pitch:0,phase:6};
  o.entities=[dragon];
  const head=perchedDragonHead(dragon);assert.equal(head.x,26.5);assert.equal(head.y,64);assert.ok(Math.abs(head.z)<1e-12);
  const first=policy.react(o);
  assert.equal(first.action.skill,'navigate');
  c.state.position={x:first.action.args.x+.5,y:first.action.args.y,z:first.action.args.z+.5};o.self.position=c.state.position;
  const second=policy.react(o);
  assert.equal(second.action.skill,'attackDragon');assert.equal(second.action.args.critical,true);
  dragon.phase=5;
  assert.equal(policy.react(o).action.skill,'evade');
  c.state.position=o.self.position={x:.5,y:64,z:.5};
  assert.equal(policy.react(o).action.skill,'wait');
  dragon.phase=6;
  o.entities.push({name:'area_effect_cloud',radius:4,position:head});
  assert.equal(policy.react(o).action.skill,'wait');
});
test('a clear head behind lingering breath requires a detour or a different opening',()=>{
  const {c,o,policy}=setup();
  const dragon={id:'4',name:'ender_dragon',position:{x:20,y:65,z:.5},yaw:90,pitch:0,phase:6};
  const cloud={id:'8',name:'area_effect_cloud',radius:4,position:{x:13.5,y:64,z:.5}};
  o.entities=[dragon,cloud];
  const move=policy.react(o).action;
  assert.equal(move?.skill,'navigate');
  assert.ok(Math.abs(move.args.z)>=1);
  for(let i=0;i<=32;i++)assert.ok(Math.hypot(i*move.args.x/32-13,i*move.args.z/32)>=5.9);
  c.world.blockAt=p=>Math.abs(p.z)<4&&p.y<64?stone:air;
  assert.equal(policy.react(o).action,null);
  cloud.position.y=52;
  assert.equal(policy.react(o).action.skill,'navigate');
});
test('a melee approach requires an observed rim and an open, supported waiting position',()=>{
  const {c,o}=setup();let t=0,visible=false;
  const bedrock={...stone,name:'bedrock'};
  const read=p=>visible&&p.y===63&&Math.hypot(p.x,p.z)<=3?bedrock:c.world.blockAt(p);
  const policy=createPerchPosition({getBlock:read,clock:()=>t});
  o.self.position={x:24.5,y:64,z:.5};
  o.inventory={'minecraft:iron_sword':1};
  assert.equal(policy.stage(o),null);
  visible=true;t+=2000;
  const move=policy.stage(o).action;
  assert.equal(move.skill,'navigate');
  assert.ok(Math.hypot(move.args.x,move.args.z)<=5.5);
  assert.equal(move.args.bridge,false);
  policy.recordResult({outcome:'failure'},move);
  t+=2000;
  assert.notDeepEqual(policy.stage(o)?.action.args,move.args);
  o.self.position={x:4.5,y:64,z:.5};
  t+=2000;
  assert.equal(policy.stage(o),null);
});
test('use the clear raised flank when breath cuts off the low side of the fountain',()=>{
  const {c,o,policy}=setup(),bedrock={...stone,name:'bedrock'};
  o.inventory={'minecraft:iron_sword':1};
  c.state.position=o.self.position={x:.5,y:61,z:-16.25};
  c.world.blockAt=p=>{
    if(p.y===60&&Math.hypot(p.x,p.z)<=3)return bedrock;
    const shelf=p.x>2||p.z>=0?62:p.x>1?61:60;
    return p.y<=shelf?stone:air;
  };
  const dragon={name:'ender_dragon',id:'7',yaw:0,pitch:0,position:{x:.5,y:64,z:.5},phase:5};
  const cloud={name:'area_effect_cloud',radius:5,position:{x:.5,y:61,z:-8.5}};
  o.entities=[dragon,cloud];
  const action=policy.react(o).action;
  assert.equal(action?.skill,'navigate');
  assert.ok(Math.abs(action.args.x)>=1);
  for(let n=0;n<=40;n++)
    assert.ok(Math.hypot(action.args.x*n/40,(action.args.z+17)*n/40-8)>=7);
  const stage=createPerchPosition({getBlock:c.world.blockAt});
  c.state.position=o.self.position={x:10.5,y:63,z:2.5};
  const move=stage.stage(o,cloud.position);
  assert.equal(move?.action?.args.y,63);
  assert.ok(Math.hypot(move.action.args.x,move.action.args.z)<=5.5);
});
test('mixed ammunition keeps arrows for flight when a nearby crystal has a clear snowball arc',()=>{
  const {o,policy}=setup();
  const crystal={id:'6',name:'end_crystal',position:{x:22.5,y:73,z:.5}};
  const dragon={id:'8',name:'ender_dragon',position:{x:23.5,y:75,z:1.5},phase:0};
  o.inventory={'minecraft:bow':1,'minecraft:arrow':7,'minecraft:snowball':28,'minecraft:iron_sword':1};
  o.entities=[crystal,dragon];
  assert.deepEqual(policy.react(o).action,{skill:'shoot',args:{entityId:'6',weapon:'snowball'}});
  crystal.position={x:29.5,y:107,z:.5};
  assert.deepEqual(policy.react(o).action,{skill:'shoot',args:{entityId:'6'}});
  o.entities=[dragon];
  assert.deepEqual(policy.react(o).action,{skill:'shoot',args:{entityId:'8'}});
});
test('a spent bow does not suppress a snowball or lure the dragon policy into futile shots',()=>{
  const {c,o,policy}=setup(),bow=c.registry.itemsByName.bow;
  const broken={name:'bow',type:bow.id,count:1,slot:36,raw:{components:[{type:'damage',data:bow.maxDurability}]}};
  c.inventory.items=()=>[broken];
  o.entities=[{id:'6',name:'end_crystal',position:{x:33,y:72,z:.5}}];
  o.inventory['minecraft:snowball']=8;
  assert.deepEqual(policy.react(o).action,{skill:'shoot',args:{entityId:'6',weapon:'snowball'}});
  o.inventory['minecraft:snowball']=0;
  assert.notEqual(policy.react(o).action?.skill,'shoot');
  broken.raw.components[0].data=0;
  assert.equal(policy.react(o).action.skill,'shoot');
});
test('the bow can arc down onto a crystal when the short trajectory strikes obsidian',()=>{
  const {c,o,policy}=setup();
  o.entities=[{id:'42',name:'end_crystal',position:{x:20.5,y:84,z:.5},velocity:{x:0,y:0,z:0}}];
  c.world.blockAt=p=>p.y<64?stone:Math.hypot(p.x-20,p.z)<=4&&p.y<84?{...stone,name:'obsidian'}:air;
  const response=policy.react(o);
  assert.deepEqual(response.action,{skill:'shoot',args:{entityId:'42'}});
  const now=Date.now();
  policy.recordResult({outcome:'success'},response.action);
  assert.ok(policy.snapshot().pendingShots[0][1]>now+4800);
  assert.equal(policy.react(o).action.skill,'wait');
});
test('an exhausted pick cannot support a reversible stone firing tower',()=>{
  const {c,o,policy}=setup();
  o.entities=[{id:'78',name:'end_crystal',position:{x:20.5,y:100,z:.5}}];
  o.inventory={'minecraft:snowball':32,'minecraft:iron_pickaxe':1};
  const pick=c.registry.itemsByName.iron_pickaxe;
  const items=[{name:'cobblestone',count:64,slot:36},{name:pick.name,type:pick.id,count:1,slot:37,
    raw:{components:[{type:'damage',data:pick.maxDurability-1}]}}];
  c.inventory.items=()=>items;
  c.world.blockAt=p=>p.y<64?stone:Math.hypot(p.x-20,p.z)<=3&&p.y<100?{...stone,name:'obsidian'}:air;
  policy.react(o);
  assert.equal(policy.snapshot().tower,null);
  items.push({name:'dirt',count:32,slot:38});
  policy.react(o);
  const tower=policy.snapshot().tower;
  assert.ok(tower);
  c.state.position=o.self.position={...tower.anchor,x:tower.anchor.x+.5,z:tower.anchor.z+.5};
  assert.equal(policy.react(o).action.args.block,'minecraft:dirt');
});
test('escape breath laterally from a short pillar and retain the descent on a high isolated one',()=>{
  const {c,o,policy}=setup();
  const cloud={name:'area_effect_cloud',position:o.self.position,metadata:{radius:3}};
  c.entities.set(7,cloud);o.entities=[cloud];
  c.pillarBlocks=new Map([[`${o.dimension}/0,63,0`,{name:'cobblestone'}]]);
  const safety=createEndSafetyReactor({client:c});
  const terrain=depth=>p=>p.y<64-depth||(p.x===0&&p.z===0&&p.y<64)?stone:air;
  c.world.blockAt=terrain(2);
  assert.equal(safety.react(o).action.skill,'evade');
  assert.equal(policy.react(o).action.skill,'evade');
  c.world.blockAt=terrain(10);
  assert.equal(safety.react(o).action.skill,'descendPillar');
});
test('snowball trajectories permit a launch far below a high crystal',()=>{
  const {c,o,policy}=setup();
  const crystal={id:'78',name:'end_crystal',position:{x:20.5,y:100,z:.5},velocity:{x:0,y:0,z:0}};
  o.entities=[crystal];
  o.inventory={'minecraft:snowball':32,'minecraft:iron_sword':1};
  c.inventory.items=()=>[{name:'cobblestone',count:64,slot:36},{name:'stone_pickaxe',type:c.registry.itemsByName.stone_pickaxe.id,count:1,slot:37}];
  c.world.blockAt=p=>p.y<64?stone:Math.hypot(p.x-20,p.z)<=3&&p.y<100?{...stone,name:'obsidian'}:air;
  policy.react(o);
  const tower=policy.snapshot().tower;
  assert.ok(tower&&tower.topY<=84&&tower.topY>=64);
  assert.equal(tower.opened,0);
  assert.equal(tower.material,'minecraft:cobblestone');
  c.state.position=o.self.position={x:tower.anchor.x+.25,y:tower.anchor.y,z:tower.anchor.z+.4};
  assert.equal(policy.react(o).action.skill,'pillar');
  c.state.position=o.self.position={...c.state.position,x:tower.anchor.x+.5,z:tower.anchor.z+.5,y:tower.topY};
  assert.deepEqual(policy.react(o).action,{skill:'shoot',args:{entityId:'78',weapon:'snowball'}});
});
test('a fully protected survivor can finish a weakened dragon when waiting cannot restore health',()=>{
  const {c,o,policy}=setup();
  const dragon={id:'4',name:'ender_dragon',position:{x:.5,y:67,z:.5},yaw:90,pitch:0,phase:6,health:28};
  o.entities=[dragon];
  c.entities.set(4,{...dragon,metadata:{phase:6,health:28}});
  c.state.position=o.self.position={x:5.5,y:64,z:.5};
  Object.assign(o.self,{health:12,food:16,onGround:true});
  o.inventory={'minecraft:iron_sword':1,'minecraft:water_bucket':1};
  o.equipment={head:{name:'iron_helmet'},chest:{name:'iron_chestplate'},
    legs:{name:'iron_leggings'},feet:{name:'iron_boots'}};
  const safety=createEndSafetyReactor({client:c});
  const hits=state=>[policy,safety].map(agent=>agent.react(state)?.action?.skill==='attackDragon');
  assert.deepEqual(hits(o),[true,true]);
  assert.deepEqual(hits({...o,inventory:{...o.inventory,'minecraft:arrow':2}}),[true,true]);
  assert.deepEqual(hits({...o,inventory:{...o.inventory,'minecraft:arrow':2,'minecraft:bow':1}}),[false,false]);
  const last={...o,self:{...o.self,health:8},entities:[{...dragon,health:18}]};
  assert.deepEqual(hits(last),[true,true]);
  for(const change of [{equipment:{}},{self:{...last.self,health:5}},{self:{...last.self,food:18}},
      {inventory:{...o.inventory,'minecraft:beef':1}},{entities:[{...dragon,health:19}]}])
    assert.deepEqual(hits({...last,...change}),[false,false]);
  for(const change of [{equipment:{}},{inventory:{'minecraft:iron_sword':1}},
      {inventory:{...o.inventory,'minecraft:bread':1}},{inventory:{...o.inventory,'minecraft:chicken':1}},
      {self:{...o.self,health:8}},{self:{...o.self,food:18}},{self:{...o.self,onGround:false}},
      {entities:[{...dragon,health:120}]},{entities:[{...dragon,health:null}]},
      {entities:[dragon,{name:'end_crystal',position:{x:26,y:78,z:3}}]}])
    assert.deepEqual(hits({...o,...change}),[false,false]);
  const cloud={name:'area_effect_cloud',position:o.self.position};
  c.entities.set(9,cloud);
  assert.deepEqual(hits({...o,entities:[dragon,cloud]}),[false,false]);
});

test('a stranded axe holder can return a close blow but cannot chase, use a weak tool or collect spare pearls',()=>{
  const {c,o,policy}=setup(),safety=createEndSafetyReactor({client:c});
  const tool=(name,slot)=>({name,type:c.registry.itemsByName[name].id,slot,count:1,raw:{components:[]}});
  const axe=tool('stone_axe',12),blade=tool('iron_sword',11);
  c.inventory.items=()=>[blade,axe];
  c.inventory.held=()=>axe;
  const dragon={id:'7',name:'ender_dragon',position:{x:.5,y:65,z:.5},yaw:90,pitch:0,phase:6,health:22};
  o.entities=[dragon];c.entities.set(7,{...dragon,metadata:{phase:6,health:22}});
  c.state.position=o.self.position={x:5.5,y:64,z:.5};
  Object.assign(o.self,{health:3,food:14,onGround:true});
  o.inventory={'minecraft:iron_sword':1,'minecraft:water_bucket':1,'minecraft:stone_axe':1};
  o.equipment={head:{name:'iron_helmet'},chest:{name:'iron_chestplate'},legs:{name:'iron_leggings'},feet:{name:'iron_boots'}};
  const close=safety.react(o).action;
  assert.equal(close?.skill,'attackDragon');assert.equal(close.args.useHeldAxe,true);
  const far={...dragon,phase:0,position:{x:31,y:80,z:14}};
  c.inventory.held=()=>null;
  assert.deepEqual(policy.react({...o,entities:[far]}).action,{skill:'select',args:{item:'minecraft:stone_axe'}});
  for(const phase of [2,3]){
    const approaching={...o,self:{...o.self,health:14},entities:[{...far,phase}]};
    assert.deepEqual(policy.react(approaching).action,{skill:'select',args:{item:'minecraft:stone_axe'}});
  }
  assert.notEqual(policy.react({...o,entities:[{...far,health:52}]}).action?.skill,'select');
  c.inventory.held=()=>axe;
  const armed={...o,self:{...o.self,health:6.3}};
  assert.equal(policy.react(armed).action?.skill,'attackDragon');
  c.inventory.held=()=>blade;
  assert.notEqual(policy.react(armed).action?.skill,'attackDragon');
  c.inventory.held=()=>axe;
  for(const change of [{equipment:{}},{self:{...o.self,food:18}},{self:{...o.self,health:0}},
      {inventory:{...o.inventory,'minecraft:bread':1}},{entities:[{...dragon,health:28}]}])
    assert.notEqual(safety.react({...o,...change}).action?.skill,'attackDragon');
  axe.raw.components=[{type:'damage',data:c.registry.itemsByName.stone_axe.maxDurability-1}];
  assert.notEqual(safety.react(o).action?.skill,'attackDragon');
  axe.raw.components=[];
  c.state.position=o.self.position={x:1.5,y:64,z:.5};
  assert.notEqual(policy.react(o).action?.skill,'navigate');
  assert.notEqual(safety.react(o).action?.skill,'attackDragon');
  o.drops=[{id:'9',position:{x:4,y:64,z:0},item:'minecraft:ender_pearl',count:2}];
  const loot=createLootReactor();
  assert.equal(loot.react(o).action,null);
  for(const item of ['light_gray_wool','white_wool','oak_sapling','coal','spider_eye','granite']){
    o.drops[0].item='minecraft:'+item;
    assert.equal(loot.react(o).action,null,item);
  }
  o.drops[0].item='minecraft:cooked_beef';
  assert.equal(loot.react(o).action?.skill,'collect');
  o.entities=[];
  o.drops[0].item='minecraft:ender_pearl';
  assert.equal(loot.react(o).action?.skill,'collect');
});
test('a lethal axe counter ends the projected breath response but an actual lingering cloud still matters',()=>{
  const {c,o}=setup(),safety=createEndSafetyReactor({client:c});
  const tool=(name,slot)=>({name,type:c.registry.itemsByName[name].id,slot,count:1,raw:{components:[]}});
  const axe=tool('stone_axe',11),blade=tool('iron_sword',12);
  c.inventory.items=()=>[axe,blade];
  c.inventory.held=()=>axe;
  const body={id:'7',name:'ender_dragon',position:{x:1.19,y:64.545,z:.815},
    yaw:-136.40625,pitch:0,metadata:{phase:7,health:1.5}};
  c.entities.set(7,body);
  c.world.blockAt=p=>p.y<62?stone:air;
  o.inventory={'minecraft:iron_sword':1,'minecraft:stone_axe':1,'minecraft:water_bucket':1};
  o.equipment={head:{name:'iron_helmet'},chest:{name:'iron_chestplate'},legs:{name:'iron_leggings'},feet:{name:'iron_boots'}};
  o.entities=[{...body,...body.metadata}];
  c.state.position=o.self.position={x:-4.795,y:62,z:6.895};
  Object.assign(o.self,{onGround:true,health:7.38,food:14});
  assert.deepEqual(safety.react(o).action,{skill:'attackDragon',args:{entityId:'7',critical:false,useHeldAxe:true}});
  c.state.position=o.self.position={x:-5.046,y:62.275,z:7.154};
  Object.assign(o.self,{health:4.26,onGround:false});
  body.metadata.health=o.entities[0].health=0;
  o.endgame={dragonDeath:{entityId:'7',confirmed:true}};
  assert.equal(safety.react(o).action,null,'ignore the dead dragon even while its rotation is still tracked');
  c.entities.set(8,{name:'area_effect_cloud',position:{...o.self.position},metadata:{radius:3}});
  assert.equal(safety.react(o).action?.skill,'evade');
});
test('the End reactor anticipates a visible incoming dragon fireball only with a supported side exit',()=>{
  const {c,o}=setup(),position=c.state.position,ground=c.world.blockAt;
  c.state.dimension=o.dimension;
  c.state.onGround=o.self.onGround=true;
  const fire={id:'91',name:'dragon_fireball',position:{x:16.5,y:69.5,z:.5},velocity:{x:-1,y:-.25,z:0}};
  const decide=(e=fire,read=ground)=>{
    c.world.blockAt=read;
    c.entities.set(91,e);
    return createEndSafetyReactor({client:c}).react(o).action;
  };
  const reaction=decide();
  assert.equal(reaction?.skill,'evade');
  assert.equal(reaction.args.entityId,'91');
  assert.equal(reaction.args.digEscape,false);
  assert.equal(decide({...fire,name:'fireball'}),null);
  assert.equal(decide({...fire,velocity:{x:1,y:.25,z:0}}),null);
  assert.equal(decide({...fire,position:{...fire.position,z:7}}),null);
  assert.equal(decide({...fire,velocity:{x:0,y:0,z:0}}),null);
  assert.equal(decide(fire,p=>p.x===6?stone:ground(p)),null,'a wall blocks sight');
  assert.equal(decide(fire,p=>p.z===0?ground(p):air),null,'narrow bridge');
  assert.equal(decide(fire,p=>p.z>=0?ground(p):air)?.skill,'evade','one clear side');
  c.entities.set(92,{name:'area_effect_cloud',position:{...position,z:7},metadata:{radius:3}});
  assert.equal(decide(fire,p=>p.z>=0?ground(p):air),null,'the only exit crosses a cloud');
  c.entities.delete(92);
  o.self.onGround=false;
  assert.equal(decide(),null);
});
test('a projectile sidestep rechecks the incoming target and the floor and releases movement when cancelled',async()=>{
  const {runAction}=await import('../packages/omconnect/src/actions.js');
  const {c,o}=setup();
  c.state.dimension=o.dimension;
  Object.assign(c.state,{health:20,food:18,onGround:true,status:'ready'});
  o.self.onGround=true;
  const ball={id:'91',name:'dragon_fireball',position:{x:16.5,y:69.5,z:.5},velocity:{x:-1,y:-.25,z:0}};
  c.entities.set(91,ball);
  const action=createEndSafetyReactor({client:c}).react(o).action;
  assert.ok(action.args.dragonFireball);
  let stops=0;
  c.stopMovement=()=>{stops++;c.control={x:0,z:0};};
  c.entities.delete(91);
  const ac=new AbortController();
  assert.ok((await runAction(c,action,ac.signal)).skipped);
  c.entities.set(91,ball);
  const first=runAction(c,action,ac.signal);
  assert.equal(Math.abs(c.control.z),1);
  c.world.blockAt=()=>air;
  assert.equal((await first).fireballDodge,true);
  assert.equal(stops,1);
  c.world.blockAt=p=>p.y<64?stone:air;
  const second=runAction(c,action,ac.signal);
  ac.abort();
  await assert.rejects(second,{name:'AbortError'});
  assert.equal(stops,2);
  assert.equal(c.control.z,0);
});
test('a critically wounded survivor can hold an outer flank for a counter without chasing the turning head',()=>{
  const {c,o,policy}=setup(),ground=c.world.blockAt;
  const tool=(name,slot)=>({name,type:c.registry.itemsByName[name].id,slot,count:1,raw:{components:[]}});
  const axe=tool('stone_axe',11),blade=tool('iron_sword',12);
  c.inventory.held=()=>axe;
  c.inventory.items=()=>[axe,blade];
  c.world.blockAt=p=>p.y===63&&Math.hypot(p.x,p.z)<=3?{...stone,name:'bedrock'}:ground(p);
  const dragon={id:'7',name:'ender_dragon',position:{x:21,y:82,z:-13},yaw:0,pitch:0,phase:0,health:12};
  o.entities=[dragon];
  c.state.position=o.self.position={x:-8.5,y:64,z:11.5};
  Object.assign(o.self,{health:4,food:13,onGround:true});
  o.inventory={'minecraft:iron_sword':1,'minecraft:stone_axe':1,'minecraft:water_bucket':1};
  o.equipment={head:{name:'iron_helmet'},chest:{name:'iron_chestplate'},legs:{name:'iron_leggings'},feet:{name:'iron_boots'}};
  const waiting=policy.react(o).action;
  assert.equal(waiting?.skill,'navigate');
  const {x,z}=waiting.args,d=Math.hypot(x+.5,z+.5);
  assert.ok(d>=7.5&&d<=8.25);
  assert.equal(waiting.args.bridge,false);assert.equal(waiting.args.excavate,false);
  const move=state=>createDragonPolicy({client:c}).react(state).action?.skill;
  for(const change of [{equipment:{}},{self:{...o.self,food:18}},{inventory:{...o.inventory,'minecraft:bread':1}},
      {entities:[{...dragon,health:22}]},{entities:[{...dragon,phase:6}]},
      {entities:[{...dragon,phase:0,position:{x:-8,y:67,z:6}}]}])
    assert.notEqual(move({...o,...change}),'navigate');
  assert.equal(move({...o,entities:[{...dragon,phase:5,position:{x:0,y:65,z:0}}]}),'navigate');
  c.state.position=o.self.position={x:x+.5,y:64,z:z+.5};
  assert.notEqual(move(o),'navigate');
});
test('a rotating head that pins an injured survivor interrupts movement even during regeneration',()=>{
  const {c,o}=setup(),safety=createEndSafetyReactor({client:c});
  const dragon={id:'7',name:'ender_dragon',position:{x:.5,y:65,z:.5},yaw:90,pitch:0,metadata:{phase:6}};
  c.entities.set(7,dragon);
  c.state.position=o.self.position={x:7.2,y:64,z:1};
  Object.assign(o.self,{onGround:true,health:11.5,food:18});
  o.inventory={'minecraft:iron_sword':1,'minecraft:water_bucket':1};
  assert.equal(safety.react(o).action?.skill,'attackDragon');
  c.nextAttackAt=performance.now()+2000;
  assert.equal(safety.react(o).action?.skill,'evade');
  c.nextAttackAt=0;
  o.self.health=7;
  assert.equal(safety.react(o).action?.skill,'evade');
  assert.ok(dragonDodgeDirection({position:o.self.position,dragon,getBlock:c.world.blockAt}));
  o.self.position={x:10,y:64,z:1};
  assert.equal(safety.react(o).action,null);
});
test('a brief roar opening accepts a strong sword when the bow is missing',()=>{
  for(const type of ['iron_sword','diamond_sword','netherite_sword']){
    const {c,o,policy}=setup();
    c.state.position=o.self.position={x:5.5,y:64,z:.5};
    o.entities=[{id:'4',name:'ender_dragon',position:{x:.5,y:67,z:.5},yaw:90,pitch:0,phase:7}];
    o.inventory={['minecraft:'+type]:1,'minecraft:arrow':1};
    const hit=policy.react(o).action;
    assert.equal(hit.skill,'attackDragon');
    assert.equal(hit.args.critical,false);
    delete o.inventory['minecraft:'+type];
    assert.equal(policy.react(o).action.skill,'evade');
  }
});
test('interrupt the approach for a sword hit, then leave before the breath attack',()=>{
  const {c,o}=setup();
  const dragon={id:'4',name:'ender_dragon',position:{x:.5,y:67,z:.5},yaw:90,pitch:0,metadata:{phase:6}};
  c.entities.set(4,dragon);
  let t=0;
  const safety=createEndSafetyReactor({client:c,clock:()=>t});
  c.state.position=o.self.position={x:5.5,y:64,z:.5};
  o.inventory={'minecraft:iron_sword':1};
  assert.equal(safety.react(o).action.skill,'attackDragon');
  dragon.metadata.phase=7;
  assert.equal(safety.react(o).action.skill,'attackDragon');
  t=1100;
  assert.equal(safety.react(o).action.skill,'evade');
  dragon.metadata.phase=5;
  assert.equal(safety.react(o).action.skill,'evade');
  dragon.metadata.phase=6;
  o.inventory['minecraft:bow']=1;o.inventory['minecraft:arrow']=32;
  assert.equal(safety.react(o).action,null);
  c.entities.set(9,{name:'area_effect_cloud',position:o.self.position});
  assert.equal(safety.react(o).priority,1000);
});
test('draw the sword in the quiet part of a flight before the short contact window',()=>{
  const {c,o,policy}=setup();
  const sword={name:'iron_sword',type:c.registry.itemsByName.iron_sword.id,slot:11,count:1};
  c.inventory.items=()=>[sword];
  o.inventory={'minecraft:iron_sword':1};
  o.self.onGround=true;
  o.entities=[{id:'4',name:'ender_dragon',position:{x:12,y:99,z:-38},yaw:62,pitch:0,phase:0}];
  assert.deepEqual(policy.react(o).action,{skill:'select',args:{item:'minecraft:iron_sword'}});
  c.inventory.held=()=>sword;
  assert.notEqual(policy.react(o).action?.skill,'select');
  c.inventory.held=()=>null;
  o.entities[0].phase=9;
  assert.notEqual(policy.react(o).action?.skill,'select');
  o.entities[0].phase=0;
  o.entities.push({name:'area_effect_cloud',position:o.self.position,radius:5});
  assert.equal(policy.react(o).action?.skill,'evade');
});

test('prepare a durable axe during flight for a single short contact when the fallback is plain iron',()=>{
  const {c,o,policy}=setup();
  const tool=name=>({name,type:c.registry.itemsByName[name].id,slot:11,count:1,raw:{components:[]}});
  const axe=tool('stone_axe'),sword=tool('iron_sword');
  axe.slot=12;
  c.inventory.items=()=>[sword,axe];
  o.inventory={'minecraft:iron_sword':1,'minecraft:stone_axe':1};
  o.self.onGround=true;
  const dragon={id:'4',name:'ender_dragon',position:{x:12,y:99,z:-38},yaw:62,pitch:0,phase:0};
  o.entities=[dragon];
  const draw=()=>policy.react(o).action;
  assert.deepEqual(draw(),{skill:'select',args:{item:'minecraft:stone_axe'}});
  axe.raw.components=[{type:'damage',data:c.registry.itemsByName.stone_axe.maxDurability-3}];
  assert.equal(draw().args.item,'minecraft:iron_sword');
  axe.raw.components=[];
  sword.raw.components=[{type:'enchantments',data:{}}];
  assert.equal(draw().args.item,'minecraft:iron_sword');
  sword.raw.components=[];
  c.inventory.held=()=>axe;
  assert.notEqual(draw()?.skill,'select');
  Object.assign(dragon,{position:{x:-5,y:67,z:.5},yaw:90,phase:6,metadata:{phase:6}});
  c.entities.set(4,dragon);
  const safety=createEndSafetyReactor({client:c});
  for(const action of [draw(),safety.react(o).action]){
    assert.equal(action.skill,'attackDragon');
    assert.equal(action.args.useHeldAxe,true);
    assert.equal(action.args.critical,false);
  }
  c.inventory.held=()=>sword;
  assert.equal(safety.react(o).action.args.useHeldAxe,undefined,'never switch to an axe during contact');
});

test('after a water landing prepare the axe during breath only from a safe grounded flank',()=>{
  const {c,o,policy}=setup();
  const tool=name=>({name,type:c.registry.itemsByName[name].id,count:1,raw:{components:[]}});
  const axe=tool('stone_axe'),sword=tool('iron_sword'),bucket=tool('water_bucket');
  c.inventory.items=()=>[sword,axe,bucket];c.inventory.held=()=>bucket;
  o.inventory={'minecraft:iron_sword':1,'minecraft:stone_axe':1,'minecraft:water_bucket':1};
  o.self.onGround=true;o.self.food=20;
  o.entities=[{id:'4',name:'ender_dragon',position:{x:0,y:65,z:0},yaw:0,pitch:0,phase:5}];
  c.state.position=o.self.position={x:2.5,y:64,z:4.5};
  assert.deepEqual(policy.react(o).action,{skill:'select',args:{item:'minecraft:stone_axe'}});
  o.self.onGround=false;
  assert.notEqual(policy.react(o).action?.skill,'select');
  o.self.onGround=true;
  o.entities.push({name:'area_effect_cloud',position:o.self.position,radius:4});
  assert.equal(policy.react(o).action.skill,'evade');
});
test('a shallow knockback over the island allows immediate contact only with a drawn, ready sword',()=>{
  const {c,o}=setup();
  const dragon={id:'4',name:'ender_dragon',position:{x:.1,y:67.2,z:.1},yaw:-52,pitch:0,metadata:{phase:6}};
  c.entities.set(4,dragon);
  const sword={name:'iron_sword',count:1,type:c.registry.itemsByName.iron_sword.id};
  const bow={name:'bow',count:1,type:c.registry.itemsByName.bow.id,
    raw:{components:[{type:'damage',data:c.registry.itemsByName.bow.maxDurability}]}};
  c.inventory.held=()=>sword;c.inventory.items=()=>[sword,bow];
  o.inventory={'minecraft:iron_sword':1,'minecraft:arrow':8,'minecraft:bow':1};
  c.state.position=o.self.position={x:-5.1,y:64.5,z:-3.4};o.self.onGround=c.state.onGround=false;
  c.state.velocity={x:-.6,y:.14,z:-.35};
  let time=0;
  const safety=createEndSafetyReactor({client:c,clock:()=>time});
  const action=()=>safety.react(o).action?.skill;
  assert.equal(action(),'attackDragon');
  c.inventory.held=()=>null;
  assert.notEqual(action(),'attackDragon','no slot change while airborne');
  c.inventory.held=()=>sword;
  c.nextAttackAt=performance.now()+1000;
  assert.notEqual(action(),'attackDragon');
  c.nextAttackAt=0;
  c.world.blockAt=p=>p.x<=-6?air:p.y<64?stone:air;
  assert.notEqual(action(),'attackDragon','no attack over a drop');
  c.world.blockAt=p=>p.y<64?stone:air;
  c.state.velocity.y=-1;
  assert.notEqual(action(),'attackDragon');
  c.state.velocity.y=.14;
  c.entities.set(7,{name:'area_effect_cloud',position:o.self.position,metadata:{radius:5}});
  assert.equal(action(),'evade');
  c.entities.delete(7);
  dragon.metadata.phase=7;
  assert.equal(action(),'attackDragon');
  time=1100;
  assert.equal(action(),'evade');
});

test('perch approach and interruption agree on an exposed near face of the head',()=>{
  const {c,o,policy}=setup();
  const dragon={id:'4',name:'ender_dragon',position:{x:-2.85,y:66.6,z:.5},yaw:90,pitch:0,phase:6,metadata:{phase:6}};
  c.entities.set(4,dragon);
  o.entities=[dragon];
  o.inventory={'minecraft:iron_sword':1};
  const safety=createEndSafetyReactor({client:c});
  assert.equal(safety.react(o).action?.skill,'attackDragon');
  assert.equal(policy.react(o).action?.skill,'attackDragon');
  c.world.blockAt=p=>p.x===2||p.y<64?stone:air;
  assert.equal(safety.react(o).action,null);
  assert.notEqual(policy.react(o).action?.skill,'attackDragon');
  c.world.blockAt=p=>p.y<64?stone:air;
  dragon.position.x=-2.25;
  assert.equal(safety.react(o).action,null);
  assert.notEqual(policy.react(o).action?.skill,'attackDragon');
});

test('slide away from a stationary dragon head on a verified tangent, never over the void',()=>{
  const {c}=setup(),position={x:7.5,y:64,z:.5};
  const dragon={id:'4',name:'ender_dragon',position:{x:.5,y:67,z:.5},yaw:90,pitch:0,metadata:{phase:7}};
  const getBlock=p=>p.z<0?air:c.world.blockAt(p);
  const dir=dragonDodgeDirection({dragon,position,getBlock});
  assert.ok(dir.z>.7);
  assert.equal(dragonDodgeDirection({dragon,position,getBlock:()=>air}),null);
  dragon.metadata.phase=0;
  assert.equal(dragonDodgeDirection({dragon,position,getBlock}),null);
});
test('trace a high shot through the physical gaps in the cage roof from supported ground',()=>{
  const {c,o,policy}=setup();
  const crystal={id:'8',name:'end_crystal',position:{x:4.5,y:83,z:.5},velocity:{x:0,y:0,z:0}};
  o.entities=[crystal];
  const bars={name:'iron_bars',boundingBox:'block',shapes:[[0,0,.4375,1,1,.5625],[.4375,0,0,.5625,1,1]]};
  c.world.blockAt=p=>{
    const x=Math.floor(p.x)-4,y=Math.floor(p.y),z=Math.floor(p.z);
    if(Math.max(Math.abs(x),Math.abs(z))<=2&&y>=83&&y<=86&&(y===86||Math.abs(x)===2||Math.abs(z)===2))return bars;
    if(Math.hypot(x,z)<=3&&y<83&&y>=64)return {...stone,name:'obsidian'};
    return y<64?stone:air;
  };
  const response=policy.react(o);
  assert.equal(response.action?.skill,'navigate');
  const q=response.action.args;
  c.state.position=o.self.position={x:q.x+.5,y:q.y,z:q.z+.5};
  assert.deepEqual(policy.react(o).action,{skill:'shoot',args:{entityId:'8'}});
  assert.equal(policy.snapshot().tower,null);
});
test('closed cage plans a reversible tower only with material, headroom and reachable support',()=>{
  const {c,policy,o}=setup();const crystal={id:'7',name:'end_crystal',position:{x:20.5,y:80,z:.5},velocity:{x:0,y:0,z:0}};o.entities=[crystal];
  c.world.blockAt=p=>{
    const x=Math.floor(p.x),y=Math.floor(p.y),z=Math.floor(p.z);
    if(x>=18&&x<=22&&z>=-2&&z<=2&&y>=80&&y<=83)return {...stone,name:'iron_bars'};
    if(x>=18&&x<=22&&z>=-2&&z<=2&&y>=64&&y<80)return {...stone,name:'obsidian'};
    return y<64?stone:air;
  };
  c.inventory.items=()=>[{name:'cobblestone',count:64,slot:36},{name:'stone_pickaxe',type:c.registry.itemsByName.stone_pickaxe.id,count:1,slot:37}];
  const result=policy.react(o);assert.equal(result.action.skill,'navigate');assert.ok(policy.snapshot().tower);
  c.state.position={x:result.action.args.x+.5,y:64,z:result.action.args.z+.5};o.self.position=c.state.position;
  assert.equal(policy.react(o).action.skill,'pillar');
  policy.recordResult({outcome:'failure'},{skill:'pillar'});policy.recordResult({outcome:'failure'},{skill:'pillar'});
  c.pillarBlocks=new Map([[`${o.dimension}/${Math.floor(c.state.position.x)},63,${Math.floor(c.state.position.z)}`,{}]]);
  assert.equal(policy.react(o).action.skill,'descendPillar');
});
