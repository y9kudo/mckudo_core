import test from 'node:test';
import assert from 'node:assert/strict';
import {createHuntingReactor,createCombatReactor} from '../overmindmc.js';
const base=()=>({dimension:'minecraft:overworld',self:{position:{x:0,y:64,z:0},health:20,food:20,freeInventorySlots:36},inventory:{},entities:[{id:'7',name:'cow',kind:'entity',position:{x:2,y:64,z:0}}],world:{sampledBlocks:[]}});
test('a fed empty-handed agent gathers tools before stockpiling meat, but hunts if hungry',()=>{
  const r=createHuntingReactor({targets:{},prepareWool:false}),o=base();assert.equal(r.react(o).action,null);
  o.self.food=10;assert.equal(r.react(o).action.skill,'combat');o.self.food=20;o.inventory['minecraft:wooden_axe']=1;assert.equal(r.react(o).action.skill,'combat');
  assert.equal(createHuntingReactor({targets:{},prepareWool:false,reserveRequiresTools:false}).react(base()).action.skill,'combat');
});
test('a travelling archer only pursues chickens for the remaining craftable batches',()=>{
  const o=base(),r=createHuntingReactor({foodReserve:0,prepareWool:false,targets:{},projectileReserve:32});
  o.entities[0].name='chicken';
  o.inventory={'minecraft:bread':19,'minecraft:arrow':8,'minecraft:feather':4,'minecraft:snowball':4};
  assert.equal(r.react(o).action,null,'first acquire a tool');
  o.inventory['minecraft:iron_sword']=1;
  assert.equal(r.react(o).action?.skill,'combat');
  o.inventory['minecraft:feather']=5;
  assert.equal(r.react(o).action,null,'8 arrows, 4 snowballs and five feather batches cover the trip');
  o.inventory['minecraft:arrow']=0;
  o.entities[0].isBaby=true;
  assert.equal(r.react(o).action,null);
  o.entities[0].isBaby=false;
  assert.equal(r.react(o).action?.skill,'combat');
  o.inventory['minecraft:snowball']=32;
  assert.equal(r.react(o).action,null);
  assert.throws(()=>createHuntingReactor({projectileReserve:-1}));
});

test('critical-health defense uses a navigation retreat when the adapter supports it',()=>{
  const r=createCombatReactor({attackPlayers:false,pathRetreat:true}),o=base();o.self.health=5;o.entities=[{id:'8',name:'zombie',kind:'entity',hostile:true,position:{x:2,y:64,z:0},health:20}];
  const escape=r.react(o);assert.equal(escape.action.skill,'evade');assert.deepEqual(escape.action.args.from,o.entities[0].position);
  o.self.health=20;assert.equal(r.react(o).action.skill,'evade','health alone does not make an unarmed survivor combat-ready');
  o.inventory['minecraft:stone_sword']=1;assert.equal(r.react(o).action.skill,'combat');
});
test('failed retreat changes to defensive combat instead of repeating the same impossible path',()=>{
  let now=1000;const r=createCombatReactor({attackPlayers:false,pathRetreat:true,clock:()=>now}),o=base();
  o.self.health=5;o.entities=[{id:'8',name:'zombie',kind:'entity',hostile:true,position:{x:2,y:64,z:0},health:20}];
  const escape=r.react(o).action;assert.equal(escape.skill,'evade');
  r.recordResult({outcome:'failure',detail:"No route through observed terrain under the current rules."},escape);
  const fallback=r.react(o).action;assert.equal(fallback.skill,'combat');assert.equal(fallback.args.retreatHealth,0);assert.equal(fallback.args.critical,false);
  now+=3100;assert.equal(r.react(o).action.skill,'evade');
});
test('retreat does not authorize attacking an unrelated player',()=>{
  const r=createCombatReactor({attackPlayers:false,pathRetreat:true}),o=base();o.self.health=4;o.entities=[{id:'9',name:'player',kind:'player',position:{x:2,y:64,z:0}}];
  assert.equal(r.react(o).action,null);
});
test('a bed far from camp and full meal reserves do not suppress the last matching wool',()=>{
  const o=base(),r=createHuntingReactor({targets:{},foodReserve:0});
  const p=o.self.position;
  o.inventory={'minecraft:white_wool':2};
  o.entities=[{id:'100',name:'sheep',woolColor:0,sheared:false,visible:true,position:{...p,x:p.x+2}}];
  o.world={sampledBlocks:[{name:'minecraft:blue_bed',position:{...p,x:p.x+100}}]};
  assert.equal(r.react(o).action?.args?.entityId,'100');
  o.world.sampledBlocks[0].position.x=p.x+4;
  assert.equal(r.react(o).action,null);
});
