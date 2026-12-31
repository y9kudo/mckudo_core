import test from 'node:test';
import {EventEmitter} from 'node:events';
import {activePortalExpeditionScenario,fullExpeditionScenario,validateScenario} from '../overmindmc.js';
import assert from 'node:assert/strict';
import {OMConnect} from '../omconnect/index.js';
import {createNightCamp} from '../src/night-camp.js';
import {createTravelSupplies,travelStock,endKit} from '../src/travel-supplies.js';
import {createFletcherSupply} from '../src/fletcher-supplies.js';
import {bypassCreeper} from '../src/terrain-traveller.js';
import {visibleWaterSource} from '../packages/omconnect/src/water.js';

const air={name:'air',shapes:[],boundingBox:'empty'};
const rock={name:'stone',shapes:[[0,0,0,1,1,1]],boundingBox:'block',diggable:true};
const water={name:'water',shapes:[],boundingBox:'empty',getProperties:()=>({level:0})};
const key=p=>[p.x,p.y,p.z].join('/');
const item=n=>'minecraft:'+n;
test('pass a pursuing creeper on the open side and ignore caves below the route',()=>{
  const p={x:0,y:70,z:0},goal={x:100,y:70,z:0};
  const mob={name:'creeper',position:{x:12,y:71,z:4}};
  const first=bypassCreeper(p,goal,[mob]);
  assert.ok(first.z<-14&&first.x<5);
  mob.position.z=-5;
  assert.ok(bypassCreeper(p,goal,[mob]).z>14);
  mob.position.y=53;
  assert.equal(bypassCreeper(p,goal,[mob]),null);
  mob.position={x:-4,y:70,z:0};
  assert.equal(bypassCreeper(p,goal,[mob]),null);
});
function site(){
  const position={x:.5,y:64,z:.5},dimension='minecraft:overworld';
  const o={self:{position,health:20,food:19,onGround:true},time:{timeOfDay:13000},dimension,inventory:{'minecraft:cobblestone':40},entities:[]};
  const blocks=new Map();
  const c={state:{position,dimension,onGround:true},entities:new Map(),world:{blockAt:q=>blocks.get(key(q))??(q.y<64?rock:air)},
    registry:{blocksByName:{}},inventory:{items:()=>[]}};
  const resourceFactory=targets=>({react:()=>({action:{skill:'plan',args:targets}})});
  return {o,c,blocks,resourceFactory};
}

test('build all observed camp walls and a ceiling before waiting, leave at dawn',()=>{
  const {o,c,blocks}=site(),camp=createNightCamp({client:c});
  const base=o.inventory[item('cobblestone')];
  for(let n=0;n<10;n++){
    const a=camp.react(o).action;
    assert.equal(a.skill,'place');
    assert.equal(a.args.y,n<4?64:n<8?65:66);
    assert.ok(!blocks.has(key(a.args)));
    blocks.set(key(a.args),{...rock,name:'cobblestone'});
    o.inventory[item('cobblestone')]--;
  }
  assert.equal(o.inventory[item('cobblestone')],base-10);
  assert.equal(camp.react(o).action.skill,'wait');
  blocks.delete('1/65/0');
  assert.equal(camp.react(o).action.skill,'place');
  o.time.timeOfDay=23700;
  assert.equal(camp.react(o).action,null);
});
test('camp respects existing beds, edit boundaries and dimension changes',()=>{
  const {o,c}=site(),camp=createNightCamp({client:c});
  o.inventory[item('blue_bed')]=1;
  assert.equal(camp.react(o).action,null);
  delete o.inventory[item('blue_bed')];
  o.dimension='minecraft:the_end';
  assert.equal(camp.react(o).action,null);
  o.dimension='minecraft:overworld';
  c.protection={check:()=>({allowed:false})};
  assert.equal(camp.react(o).action,null);
});
test('only an actual failed bed attempt triggers the fallback camp',()=>{
  const {o,c}=site(),core=new EventEmitter(),camp=createNightCamp({client:c});
  const detach=camp.attach(core);
  o.world={sampledBlocks:[{name:'white_bed',position:{x:25,y:64,z:0}}]};
  o.inventory[item('red_bed')]=1;
  o.time.timeOfDay=12100;
  assert.equal(camp.react(o).action.skill,'prepareBed');
  core.emit('action:finish',{rule:'other',skill:'prepareBed',outcome:'failure'});
  assert.equal(camp.react(o).action.skill,'prepareBed');
  core.emit('action:finish',{rule:camp.id,skill:'prepareBed',outcome:'failure'});
  assert.equal(camp.react(o).action.skill,'place');
  detach();
  assert.equal(core.listenerCount('action:finish'),0);
});
test('the active portal survey has explicit travel stages and leaves the default expedition intact',()=>{
  const directions=scenario=>validateScenario(scenario).steps.filter(s=>s.type==='travel').map(s=>s.dimension);
  const survey=activePortalExpeditionScenario();
  assert.deepEqual(directions(survey),['minecraft:the_end']);
  assert.equal(survey.steps.at(-1).type,'dragon');
  const crossed=activePortalExpeditionScenario({visitNether:true,returnHome:true});
  assert.deepEqual(directions(crossed),['minecraft:the_nether','minecraft:overworld','minecraft:the_end','minecraft:overworld']);
  assert.equal(crossed.steps.some(s=>s.type==='eyes'),false);
  assert.ok(fullExpeditionScenario().steps.some(s=>s.type==='eyes'));
  assert.throws(()=>activePortalExpeditionScenario({visitNether:1}),/visitNether/);
  assert.throws(()=>activePortalExpeditionScenario({returnHome:'yes'}),/returnHome/);
});
test('carry mixed rations and prepare food from real ingredients',()=>{
  const {o,c,resourceFactory}=site(),supply=createTravelSupplies({client:c,resourceFactory});
  Object.assign(o.inventory,{'minecraft:cod':4,'minecraft:bread':3,'minecraft:cooked_chicken':2});
  assert.equal(travelStock(o).rations,5);
  assert.equal(travelStock(o).raw,4);
  assert.deepEqual(supply.react(o).action.args,{'minecraft:cooked_cod':2});
  o.entities.push({name:'zombie',hostile:true,position:{x:3,y:64,z:0}});
  assert.equal(supply.react(o),null);
});
test('arrows use complete batches and a shovel is needed for snow layers',()=>{
  const {o,c,blocks,resourceFactory}=site(),supply=createTravelSupplies({client:c,resourceFactory});
  blocks.set('1/64/0',{name:'snow'});
  assert.equal(supply.react(o),null);
  o.inventory[item('stone_shovel')]=1;
  assert.equal(supply.react(o).action.args.block,item('snow'));
  Object.assign(o.inventory,{'minecraft:feather':3,'minecraft:flint':2,'minecraft:arrow':3});
  assert.deepEqual(supply.react(o).action.args,{'minecraft:arrow':11});
  o.inventory[item('string')]=3;
  assert.deepEqual(supply.react(o).action.args,{'minecraft:bow':1});
});
test('wait for a job change, sell sticks, buy arrows and check the bow budget',()=>{
  const {o,c,resourceFactory}=site();
  o.time.timeOfDay=4500;
  const npc={id:'60',name:'villager',position:{x:2.5,y:64,z:.5},metadata:{villager_data:{villagerProfession:0}}};
  c.entities.set(npc.id,npc);
  const policy=createFletcherSupply({client:c,resourceFactory});
  const choose=()=>policy.react(o,{arrows:16})?.action;
  npc.position.y=30;
  assert.equal(choose(),undefined);
  npc.position.y=64;
  assert.deepEqual(choose().args,{'minecraft:fletching_table':1});
  o.inventory[item('fletching_table')]=1;
  const placed=choose();
  assert.equal(placed.skill,'place');
  policy.recordResult({outcome:'success'},placed);
  delete o.inventory[item('fletching_table')];
  assert.equal(choose().skill,'wait');
  npc.metadata.villager_data.villagerProfession=7;
  assert.deepEqual(choose().args,{'minecraft:stick':64});
  o.inventory[item('stick')]=32;
  assert.equal(choose().args.receive,item('emerald'));
  o.inventory[item('emerald')]=3;
  assert.equal(choose().args.receive,item('arrow'));
  o.inventory[item('arrow')]=16;
  o.inventory[item('emerald')]=2;
  assert.equal(choose().args.receive,item('bow'));
  o.inventory[item('bow')]=1;
  assert.equal(choose(),undefined);
});
test('commit to the portal descent with confirmed gear and a mixed food reserve',()=>{
  const {o,c,resourceFactory}=site(),policy=createTravelSupplies({client:c,resourceFactory});
  o.equipment={chest:{item:item('iron_chestplate'),count:1}};
  Object.assign(o.inventory,{'minecraft:iron_sword':1,'minecraft:stone_pickaxe':2,'minecraft:cobblestone':110,
    'minecraft:cooked_mutton':5,'minecraft:bread':4,'minecraft:snowball':31});
  assert.equal(policy.departure(o).ready,false);
  o.inventory[item('snowball')]=32;
  assert.equal(policy.departure(o).ready,true);
  o.inventory[item('bread')]=3;
  assert.equal(endKit(o).ready,false);
  assert.equal(policy.departure(o).ready,true);
  assert.equal(policy.departure({...o,inventory:{}}).ready,false);
  o.inventory[item('snowball')]=0;
  o.inventory[item('bread')]=4;
  o.inventory[item('arrow')]=128;
  assert.equal(endKit(o).ready,false);
  o.inventory[item('bow')]=1;
  assert.equal(endKit(o).weapon,'bow');
  assert.equal(policy.departure(o).ready,true);
});
test('only the first reachable, permitted source can fill an empty bucket',()=>{
  const {o,c,blocks,resourceFactory}=site(),q={x:1,y:63,z:0};
  const policy=createTravelSupplies({client:c,resourceFactory});
  o.inventory[item('bucket')]=1;
  blocks.set(key(q),water);
  assert.equal(visibleWaterSource(c,q),true);
  assert.deepEqual(policy.react(o).action,{skill:'fillWaterBucket',args:q});
  blocks.set('1/64/0',water);
  assert.equal(visibleWaterSource(c,q),false);
  blocks.set('1/64/0',rock);
  assert.equal(visibleWaterSource(c,q),false);
  blocks.delete('1/64/0');
  blocks.set(key(q),{...water,getProperties:()=>({level:2})});
  assert.equal(visibleWaterSource(c,q),false);
  blocks.set(key(q),water);
  c.protection={check:()=>({allowed:false})};
  assert.equal(policy.react(o),null);
});
test('water collection is confirmed only by the returned inventory',async()=>{
  const {c,blocks}=site(),client=new OMConnect({username:'River4'}),p={x:1,y:63,z:0};
  blocks.set(key(p),water);
  Object.assign(client.state,c.state,{status:'ready',health:20});
  client.world.blockAt=c.world.blockAt;
  client.inventory.slots[36]={name:'bucket',item:'minecraft:bucket',type:1,count:1,slot:36};
  client.lookAt=()=>{};client.waitForLook=async()=>{};
  let sends=0;
  client.write=n=>{
    if(n!=='use_item')return;
    sends++;
    client.inventory.slots[36]={name:'water_bucket',item:'minecraft:water_bucket',type:2,count:1,slot:36};
    client.emit('inventory');
  };
  const r=await client.execute({skill:'fillWaterBucket',args:p});
  assert.equal(r.serverConfirmed,true);
  assert.equal(sends,1);
  await assert.rejects(client.execute({skill:'fillWaterBucket',args:p}),/empty bucket/);
});
test('an explorer walks to a dry bank and rechecks the water at the new position',async()=>{
  const {o,c,blocks,resourceFactory}=site(),q={x:17,y:63,z:0};
  o.inventory[item('bucket')]=1;
  blocks.set(key(q),water);
  c.world.findBlocks=async({names})=>({blocks:names.includes('water')?[{name:item('water'),position:q}]:[]});
  const policy=createTravelSupplies({client:c,resourceFactory});
  assert.equal(policy.react(o),null);
  await new Promise(resolve=>setImmediate(resolve));
  const walk=policy.react(o).action;
  assert.equal(walk.skill,'navigate');
  assert.equal(walk.args.bridge,false);
  assert.equal(walk.args.excavate,false);
  assert.equal(walk.args.y,64);
  c.state.position=o.self.position={x:walk.args.x+.5,y:64,z:walk.args.z+.5};
  assert.equal(policy.react(o).action.skill,'fillWaterBucket');
  blocks.set(key(q),rock);
  assert.equal(policy.react(o),null);
});
