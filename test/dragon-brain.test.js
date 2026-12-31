import test from 'node:test';
import assert from 'node:assert/strict';
import {createDragonPolicy,dragonExpeditionScenario,validateScenario} from '../overmindmc.js';
import {createOMConnect,perchedDragonHead} from '../omconnect/index.js';
import {createPerchPosition} from '../src/perch-position.js';
import {createEndSafetyReactor} from '../src/endgame.js';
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
test('snowball trajectories permit a launch far below a high crystal',()=>{
  const {c,o,policy}=setup();
  const crystal={id:'78',name:'end_crystal',position:{x:20.5,y:100,z:.5},velocity:{x:0,y:0,z:0}};
  o.entities=[crystal];
  o.inventory={'minecraft:snowball':32,'minecraft:iron_sword':1};
  c.inventory.items=()=>[{name:'cobblestone',count:64,slot:36}];
  c.world.blockAt=p=>p.y<64?stone:Math.hypot(p.x-20,p.z)<=3&&p.y<100?{...stone,name:'obsidian'}:air;
  policy.react(o);
  const tower=policy.snapshot().tower;
  assert.ok(tower&&tower.topY<=84&&tower.topY>=64);
  c.state.position=o.self.position={x:tower.anchor.x+.25,y:tower.anchor.y,z:tower.anchor.z+.4};
  assert.equal(policy.react(o).action.skill,'pillar');
  c.state.position=o.self.position={...c.state.position,x:tower.anchor.x+.5,z:tower.anchor.z+.5,y:tower.topY};
  assert.deepEqual(policy.react(o).action,{skill:'shoot',args:{entityId:'78',weapon:'snowball'}});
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
test('closed cage plans a reversible tower only with material, headroom and reachable support',()=>{
  const {c,policy,o}=setup();const crystal={id:'7',name:'end_crystal',position:{x:20.5,y:80,z:.5},velocity:{x:0,y:0,z:0}};o.entities=[crystal];
  c.world.blockAt=p=>{
    const x=Math.floor(p.x),y=Math.floor(p.y),z=Math.floor(p.z);
    if(x>=18&&x<=22&&z>=-2&&z<=2&&y>=80&&y<=83)return {...stone,name:'iron_bars'};
    if(x>=18&&x<=22&&z>=-2&&z<=2&&y>=64&&y<80)return {...stone,name:'obsidian'};
    return y<64?stone:air;
  };
  c.inventory.items=()=>[{name:'cobblestone',count:64,slot:36}];
  const result=policy.react(o);assert.equal(result.action.skill,'navigate');assert.ok(policy.snapshot().tower);
  c.state.position={x:result.action.args.x+.5,y:64,z:result.action.args.z+.5};o.self.position=c.state.position;
  assert.equal(policy.react(o).action.skill,'pillar');
  policy.recordResult({outcome:'failure'},{skill:'pillar'});policy.recordResult({outcome:'failure'},{skill:'pillar'});
  c.pillarBlocks=new Map([[`${o.dimension}/${Math.floor(c.state.position.x)},63,${Math.floor(c.state.position.z)}`,{}]]);
  assert.equal(policy.react(o).action.skill,'descendPillar');
});
