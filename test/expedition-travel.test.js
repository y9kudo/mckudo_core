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
import {createPortalSurvey} from '../src/portal-survey.js';
import {createScenario} from '../src/scenario.js';
import {catalogFromMinecraftData} from '../src/catalog.js';
import minecraftData from 'minecraft-data';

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
  const resourceFactory=targets=>({react:()=>({action:{skill:'plan',args:targets},reason:'Plan a resource request.'})});
  return {o,c,blocks,resourceFactory};
}

test('a bow supply search climbs out of a roofed ravine instead of sending a returning miner back downstairs',()=>{
  const {o,c,resourceFactory}=site();
  Object.assign(o.inventory,{'minecraft:iron_pickaxe':1,'minecraft:iron_sword':1});
  Object.assign(c.world,{minY:-64,height:384});
  const home={x:-100,y:64,z:0};
  const supply=createTravelSupplies({client:c,resourceFactory});
  let roof=true;
  c.world.blockAt=q=>q.y<59-Math.max(-4,Math.min(2,q.x))||roof&&q.y>=66&&q.y<69?rock:air;
  // The surface search points east, straight down the same two stairs
  // that the resource planner just climbed from below the cave lip.
  Object.assign(o.self.position,{x:.5,y:59,z:.5});
  const first=supply.roam(o,home)?.action;
  assert.equal(first?.skill,'navigate');
  assert.ok(first.args.y>59,'prefer the observed ascending steps to another descent');
  Object.assign(o.self.position,{x:1.5,y:58,z:.5});
  const next=supply.roam(o,home)?.action;
  assert.equal(next?.skill,'navigate');
  assert.ok(next.args.y>58,'keep the same climbing policy across the height boundary');
  roof=false;
  const open=createTravelSupplies({client:c,resourceFactory}).roam(o,home)?.action;
  assert.equal(open?.skill,'navigate');
  assert.ok(open.args.x>1,'a low open valley still permits an ordinary search');
});

test('cook a carried meal only behind complete night walls in a verified personal furnace',()=>{
  const {o,c,blocks}=site(),camp=createNightCamp({client:c,cookAtCamp:true});
  const core=new EventEmitter();
  camp.attach(core);
  Object.assign(o.inventory,{[item('furnace')]:1,[item('porkchop')]:4,[item('coal')]:2});
  const furnace={x:1,y:64,z:0};
  let owned=true;
  c.protection={check:()=>({allowed:true}),owns:(dimension,q)=>owned&&key(q)===key(furnace)};
  const wall=camp.react(o).action;
  assert.deepEqual(wall,{skill:'place',args:{...furnace,block:item('furnace')}});
  blocks.set(key(furnace),{...rock,name:'furnace'});
  delete o.inventory[item('furnace')];
  for(let i=0;i<9;i++){
    const action=camp.react(o).action;
    assert.equal(action.skill,'place','walls and roof take precedence over food');
    blocks.set(key(action.args),rock);
  }
  const next=()=>camp.react(o).action;
  owned=false;
  assert.equal(next().skill,'wait');
  owned=true;
  o.time.timeOfDay=23200;
  assert.equal(next().skill,'wait','avoid waiting for output after dawn');
  o.time.timeOfDay=16000;
  o.entities=[{kind:'player',position:{x:4,y:64,z:2}}];
  assert.equal(next().skill,'wait');
  o.entities=[];
  const a=next();
  assert.equal(a.skill,'smelt');
  assert.equal(a.args.item,item('cooked_porkchop'));
  assert.equal(a.args.input,item('porkchop'));
  assert.deepEqual(a.args.campFurnace,furnace);
  assert.equal(a.args.count,3);
  core.emit('action:finish',{rule:'overmind:night-camp',skill:'smelt',outcome:'failure'});
  assert.equal(next().skill,'wait','a blocked station cannot monopolize the shelter');
});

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
test('a failed bed on a narrow bridge gets one supported floor extension before falling back to cover',()=>{
  const {o,c,blocks}=site(),core=new EventEmitter(),camp=createNightCamp({client:c});
  const detach=camp.attach(core);
  o.inventory[item('white_bed')]=1;
  o.time.timeOfDay=12020;
  c.world.blockAt=p=>blocks.get(key(p))??(p.x===0&&p.z===0&&p.y===63?rock:air);
  const confirm=(skill,outcome)=>core.emit('action:finish',{rule:camp.id,skill,outcome});
  assert.equal(camp.react(o).action.skill,'prepareBed');
  confirm('prepareBed','failure');
  for(const x of [1,2]){
    const a=camp.react(o).action;
    assert.equal(a.skill,'place');
    assert.deepEqual([a.args.x,a.args.y,a.args.z],[x,63,0]);
    blocks.set(key(a.args),{...rock,name:'cobblestone'});
    o.inventory[item('cobblestone')]--;
    confirm('place','success');
  }
  assert.equal(camp.react(o).action.skill,'prepareBed');
  confirm('prepareBed','success');
  delete o.inventory[item('white_bed')];
  o.world={sampledBlocks:[{name:item('white_bed'),position:{x:1,y:64,z:0}}]};
  assert.equal(camp.react(o).action.skill,'wait');
  o.time.timeOfDay=12800;
  assert.equal(camp.react(o).action,null);
  detach();
});

test('the bed extension avoids protected and occupied cells and stops on a failed placement',()=>{
  const {o,c}=site(),core=new EventEmitter(),camp=createNightCamp({client:c});
  const detach=camp.attach(core);
  c.world.blockAt=p=>p.x===0&&p.z===0&&p.y===63?rock:air;
  c.protection={check:({position:p})=>({allowed:p.x<1&&p.z>=0})};
  o.entities=[{kind:'player',id:'42',position:{x:-1.5,y:64,z:.5}}];
  o.inventory[item('red_bed')]=1;
  o.time.timeOfDay=12100;
  core.emit('action:finish',{rule:camp.id,skill:'prepareBed',outcome:'failure'});
  const step=camp.react(o).action;
  assert.deepEqual([step?.args.x,step?.args.y,step?.args.z],[0,63,1]);
  core.emit('action:finish',{rule:camp.id,skill:'place',outcome:'failure'});
  assert.notDeepEqual(camp.react(o).action,step);
  detach();
});

test('on a narrow underground stair a bed alcove requires a dry enclosed wall and a safe roof',()=>{
  for(const issue of ['none','lava','open cave','gravel','protected','no tool','player','hostile','late']){
    const {o,c,blocks}=site(),core=new EventEmitter(),camp=createNightCamp({client:c});
    const detach=camp.attach(core);
    o.inventory[item('white_bed')]=1;
    if(issue!=='no tool')o.inventory[item('stone_pickaxe')]=2;
    o.time.timeOfDay=issue==='late'?14900:11710;
    const allowed=p=>p.x>0&&p.z===0&&issue!=='protected';
    c.protection={check:({position})=>({allowed:allowed(position)})};
    c.world.blockAt=q=>blocks.get(key(q))??(q.x===0&&q.z===0&&[64,65].includes(q.y)?air:rock);
    if(issue==='lava')blocks.set('2/64/1',{...water,name:'lava'});
    if(issue==='open cave')blocks.set('3/65/0',air);
    if(issue==='gravel')blocks.set('1/66/0',{...rock,name:'gravel'});
    if(issue==='player')o.entities=[{kind:'player',position:{x:1.9,y:64,z:.5}}];
    if(issue==='hostile')o.entities=[{hostile:true,position:{x:4,y:64,z:1}}];
    const confirm=(skill,outcome)=>core.emit('action:finish',{rule:camp.id,skill,outcome});
    confirm('prepareBed','failure');
    if(issue!=='none'){
      assert.notEqual(camp.react(o).action?.skill,'dig',issue);
    }else{
      for(const x of [1,2])for(const y of [65,64]){
        const a=camp.react(o).action;
        assert.equal(a.skill,'dig');
        assert.deepEqual([a.args.x,a.args.y,a.args.z],[x,y,0]);
        blocks.set(key(a.args),air);
        confirm('dig','success');
      }
      assert.equal(camp.react(o).action.skill,'prepareBed');
      confirm('prepareBed','failure');
      assert.notEqual(camp.react(o).action?.skill,'prepareBed');
    }
    detach();
  }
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
test('a Nether survey makes the bucket alongside its iron gear and keeps a filled one after returning',()=>{
  const crossed=validateScenario(activePortalExpeditionScenario({visitNether:true}));
  const bucket=step=>step.targets?.[item('bucket')]===1;
  const before=crossed.steps.findIndex(step=>step.id==='portal-materials');
  assert.ok(crossed.steps.slice(0,before).some(bucket));
  assert.equal(crossed.steps.slice(before).some(bucket),false);
  assert.ok(activePortalExpeditionScenario().steps.some(bucket),'the direct journey must still prepare a bucket');
  const {c,o,resourceFactory}=site();
  const supply=createTravelSupplies({client:c,resourceFactory,requireWater:true});
  Object.assign(o.inventory,{'minecraft:iron_sword':1,'minecraft:iron_pickaxe':1,'minecraft:snowball':32,
    'minecraft:iron_chestplate':1,'minecraft:cobblestone':130,'minecraft:bread':14});
  assert.deepEqual(supply.departure(o).tools,{[item('bucket')]:1});
  o.inventory[item('bucket')]=1;
  assert.equal(supply.departure(o).ready,false);
  delete o.inventory[item('bucket')];
  o.inventory[item('water_bucket')]=1;
  assert.equal(supply.departure(o).ready,true);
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
test('top up crystal shots in four-arrow batches using local gravel only when useful',()=>{
  const {o,c,resourceFactory,blocks}=site();
  const supply=createTravelSupplies({client:c,resourceFactory});
  const place={x:2,y:63,z:0};
  const next=()=>supply.react(o,{allowSnow:true})?.action;
  Object.assign(o.inventory,{'minecraft:bow':1,'minecraft:feather':5,'minecraft:arrow':25,
    'minecraft:snowball':4,'minecraft:bread':18,'minecraft:stone_shovel':1,'minecraft:iron_sword':1});
  o.world={sampledBlocks:[{name:item('gravel'),position:place}]};
  assert.equal(next(),undefined,'ignore stale terrain');
  blocks.set(key(place),{...rock,name:'gravel'});
  assert.deepEqual(next()?.args,{'minecraft:arrow':29});
  o.inventory[item('flint')]=4;
  assert.deepEqual(next()?.args,{'minecraft:arrow':29},'carry spare flint instead of overspending');
  o.inventory[item('arrow')]=29;
  assert.equal(next(),undefined);
});

test('a stocked explorer at a known portal can work a nearby dry gravel deposit in measured batches',()=>{
  const {o,c,resourceFactory,blocks}=site();
  const q={x:11,y:54,z:2},gravel={...rock,name:'gravel'};
  const supply=createTravelSupplies({client:c,resourceFactory});
  const next=stocking=>supply.react(o,{allowSnow:true,stocking})?.action;
  Object.assign(o.inventory,{[item('bow')]:1,[item('feather')]:8,[item('bread')]:12,[item('stone_shovel')]:1,
    [item('stick')]:10,[item('iron_pickaxe')]:1});
  o.world={sampledBlocks:[{name:item('gravel'),position:q}]};
  blocks.set(key(q),gravel);
  assert.equal(next(false),undefined,'continue the survey while looking for a portal');
  assert.deepEqual(next(true)?.args,{[item('arrow')]:4});
  blocks.set(key({...q,y:q.y+1}),water);
  assert.equal(next(true),undefined,'no excavation under water');
  blocks.set(key({...q,y:q.y+1}),rock);
  c.protection={check:()=>({allowed:false})};
  assert.equal(next(true),undefined);
  delete c.protection;
  o.inventory[item('bow')]=0;
  assert.equal(next(true),undefined,'loose arrows alone cannot clear a crystal');
});

test('a ready traveller follows a verified web cluster for bow string only away from spawners',async()=>{
  const {o,c,resourceFactory,blocks}=site();
  let now=10;
  const supply=createTravelSupplies({client:c,resourceFactory,clock:()=>now});
  const next=(stocking=true)=>supply.react(o,{allowSnow:true,stocking})?.action;
  const sites=['cobweb','cobweb','cobweb','spawner'].map((name,i)=>({name:item(name),position:{x:5+i,y:47,z:0}}));
  c.world.findBlocks=async({names})=>({blocks:sites.filter(b=>names.includes(b.name.slice(10)))});
  for(const b of sites){
    blocks.set(key(b.position),{...air,name:b.name.slice(10)});
    blocks.set(key({...b.position,y:48}),air);
    blocks.set(key({...b.position,z:1}),air);
    blocks.set(key({...b.position,y:48,z:1}),air);
  }
  Object.assign(o.inventory,{[item('iron_sword')]:1,[item('feather')]:8,[item('bread')]:16,[item('stick')]:10,
    [item('iron_pickaxe')]:1,[item('oak_log')]:2});
  assert.equal(next(),undefined);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(next(),undefined,'stay outside an observed spawner activation area');
  blocks.delete(key(sites.pop().position));
  now+=6000;next();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(next(false),undefined,'deep detours are reserved for the final supply check');
  const step=next();
  assert.equal(step?.skill,'navigate');
  assert.ok(step.args.x>=3&&step.args.x<=5,'walk across the dry surface before beginning the descent');
  c.protection={check:()=>({allowed:false})};
  assert.equal(next(),undefined);
  delete c.protection;
  o.inventory[item('feather')]=0;
  assert.equal(next(),undefined,'no descent for a bow until the ammunition budget is covered');
  o.inventory[item('feather')]=8;
  o.inventory[item('string')]=0;
  for(let n=0;n<100&&o.inventory[item('string')]<3;n++){
    const a=next(),q=a?.args;
    assert.ok(a,'follow the cluster until three strings are collected');
    const cell=c.world.blockAt(q);
    if(a.skill==='navigate'){
      assert.equal(cell,air,'do not walk straight through stone or a cobweb');
      assert.equal(c.world.blockAt({...q,y:q.y-1}).boundingBox,'block');
      o.self.position=c.state.position={x:q.x+.5,y:q.y,z:q.z+.5};
    }else{
      assert.equal(a.skill,'dig');
      assert.notEqual(key(q),key({x:Math.floor(o.self.position.x),y:o.self.position.y-1,z:Math.floor(o.self.position.z)}));
      if(cell.name==='cobweb')o.inventory[item('string')]++;
      else assert.equal(cell,rock);
      blocks.set(key(q),air);
    }
    now+=1300;supply.recordResult({outcome:'success'},a);
  }
  assert.equal(o.inventory[item('string')],3);
  assert.deepEqual(next()?.args,{[item('bow')]:1});
});

test('a final supply check can reach a distant cluster without descending early or trusting a partial scan',async()=>{
  for(const issue of ['none','prefer shallow','truncated','trap','single','tools','unloaded','nearby enemy','scouting']){
    const {o,c,resourceFactory,blocks}=site();
    const supply=createTravelSupplies({client:c,resourceFactory});
    const next=()=>supply.react(o,{allowSnow:true,stocking:issue!=='scouting'})?.action;
    const group=(x,y)=>[0,1,2].map(i=>({name:item('cobweb'),position:{x:x+i,y,z:0}}));
    const sites=group(138,40);
    if(issue==='single')sites.length=1;
    if(issue==='prefer shallow')sites.unshift(...group(-90,-32));
    if(issue==='trap')sites.push({name:item('spawner'),position:{x:152,y:40,z:0}});
    for(const b of sites){
      blocks.set(key(b.position),{...air,name:b.name.slice(10)});
      blocks.set(key({...b.position,y:b.position.y+1}),air);
      blocks.set(key({...b.position,z:1}),air);
      blocks.set(key({...b.position,z:1,y:b.position.y+1}),air);
    }
    if(issue==='unloaded'){
      const original=c.world.blockAt;
      c.world.blockAt=q=>q.x>=145?null:original(q);
    }
    c.world.findBlocks=async({names,radius})=>({truncated:issue==='truncated',blocks:sites.filter(b=>
      names.includes(b.name.slice(10))&&Math.hypot(b.position.x,b.position.y-64)<radius)});
    Object.assign(o.inventory,{[item('iron_sword')]:1,[item('feather')]:8,[item('bread')]:16,[item('stick')]:10,
      [item('iron_pickaxe')]:1,[item('oak_log')]:2});
    if(issue==='tools')o.inventory[item('iron_pickaxe')]=0;
    if(issue==='nearby enemy')o.entities.push({name:'cave_spider',hostile:true,position:{x:140,y:40,z:1}});
    assert.equal(next(),undefined);
    await new Promise(resolve=>setImmediate(resolve));
    const a=next();
    if(issue==='none'||issue==='prefer shallow'){
      assert.equal(a?.skill,'navigate',issue);
      assert.ok(a.args.x>0&&a.args.y===64,'prefer a shallower trip along the surface');
    }else assert.equal(a,undefined,issue);
  }
});

test('a web trip measures executed attempts, excluding overnight shelter and cancelled plans',async()=>{
  const {o,c,blocks,resourceFactory}=site();
  let now=450;
  const webs=[0,1,2,3].map(i=>({name:item('cobweb'),position:{x:35+i,y:32,z:0}}));
  for(const b of webs)blocks.set(key(b.position),{...air,name:'cobweb'});
  c.world.findBlocks=async({names})=>({blocks:names.includes('cobweb')?webs:[]});
  Object.assign(o.inventory,{[item('iron_sword')]:1,[item('feather')]:8,[item('bread')]:16,
    [item('iron_pickaxe')]:1,[item('oak_log')]:4,[item('stick')]:8});
  const supplies=createTravelSupplies({client:c,resourceFactory,clock:()=>now});
  const next=()=>supplies.react(o,{stocking:true,allowSnow:true})?.action;
  assert.equal(next(),undefined);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(next()?.skill,'navigate');
  now+=590000;
  assert.equal(next()?.skill,'navigate','a night in the shelter is not a failed trip');
  for(let i=0;i<18;i++){
    const a=next();
    assert.equal(a?.skill,'navigate');
    supplies.recordResult({outcome:'cancelled'},a);
    now+=300;
  }
  let attempts=0;
  for(;attempts<24;attempts++){
    const a=next();
    if(!a)break;
    supplies.recordResult({outcome:'success'},a);
    now+=500;
  }
  assert.ok(attempts>=6&&attempts<24,'stop returning to an unchanged position');
  assert.equal(next(),undefined);
  now+=181000;
  assert.equal(next()?.skill,'navigate','the temporary exclusion expires');
  for(let i=0;i<40;i++){
    const step=next();
    assert.ok(step,'successful cuts keep a slow approach active');
    const action=i%3?step:{skill:'dig',args:{x:i,y:64,z:2,block:item('stone')}};
    supplies.recordResult({outcome:'success'},action);
    now+=1000;
  }
});

test('before a web shaft, collect nearby logs to make a table, bow, arrows and a spare pick',async()=>{
  const {o,c,blocks,resourceFactory}=site();
  const webs=[0,1,2].map(i=>({name:item('cobweb'),position:{x:8+i,y:20,z:0}}));
  for(const b of webs)blocks.set(key(b.position),{...air,name:'cobweb'});
  const tree={name:item('birch_log'),position:{x:4,y:64,z:2}};
  blocks.set(key(tree.position),{...rock,name:'birch_log'});
  c.world.findBlocks=async({names})=>({blocks:names.includes('cobweb')?webs:[]});
  o.time.timeOfDay=3400;
  o.world={sampledBlocks:[tree]};
  Object.assign(o.inventory,{[item('iron_sword')]:1,[item('iron_pickaxe')]:1,[item('bread')]:16,
    [item('feather')]:8,[item('arrow')]:4,[item('oak_planks')]:3,[item('stick')]:3});
  const policy=createTravelSupplies({client:c,resourceFactory});
  const next=()=>policy.react(o,{allowSnow:true,stocking:true})?.action;
  assert.equal(next(),undefined);
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(next()?.args,{'#logs':2});
  o.inventory[item('birch_log')]=1;
  assert.deepEqual(next()?.args,{'#logs':2});
  o.inventory[item('birch_log')]=2;
  assert.equal(next()?.skill,'navigate');
  o.inventory[item('birch_log')]=0;
  o.inventory[item('crafting_table')]=1;
  o.inventory[item('stick')]=12;
  assert.equal(next()?.skill,'navigate');
  o.inventory[item('crafting_table')]=0;
  blocks.set(key(tree.position),air);
  assert.equal(next()?.skill,'navigate','a stale log must not divert the expedition');
});

test('a dedicated world can provide the last plank for a bow workbench from a verified mine beam',()=>{
  for(const issue of ['none','protected','unknown policy','protected area','ceiling','water','floor','no rail',
    'no fence','player','enemy','night','unloaded','table','enough','wood','no string','ordinary travel','hidden']){
    const {o,c,blocks,resourceFactory}=site();
    const q={x:2,y:66,z:0};
    const set=(p,name,solid=false)=>blocks.set(key(p),{...(solid?rock:air),name});
    for(const z of [-1,0,1]){
      set({...q,z},'oak_planks',true);
      if(z)for(const y of [64,65])set({...q,y,z},'oak_fence');
    }
    set({...q,y:64},'rail');
    c.protection={structures:false,check:()=>({allowed:true})};
    o.time.timeOfDay=400;
    Object.assign(o.inventory,{[item('iron_sword')]:1,[item('stone_axe')]:1,[item('iron_pickaxe')]:1,
      [item('string')]:1,[item('feather')]:8,[item('bread')]:16,[item('stick')]:3,[item('oak_planks')]:3});
    if(issue==='protected')c.protection.structures=true;
    if(issue==='unknown policy')delete c.protection;
    if(issue==='protected area')c.protection.check=()=>({allowed:false});
    if(issue==='ceiling')set({...q,y:67},'gravel',true);
    if(issue==='unloaded')blocks.set(key({...q,y:67}),null);
    if(issue==='water')set({...q,x:3},'water');
    if(issue==='floor')o.self.position.y=67;
    if(issue==='no rail')blocks.delete(key({...q,y:64}));
    if(issue==='no fence')blocks.delete(key({...q,y:65,z:1}));
    if(issue==='hidden')for(const y of [65,66])set({...q,x:1,y},'stone',true);
    if(issue==='night')o.time.timeOfDay=14900;
    if(issue==='player')o.entities.push({name:'player',kind:'player',position:{x:14,y:64,z:0}});
    if(issue==='enemy')o.entities.push({name:'zombie',hostile:true,position:{x:13,y:64,z:0}});
    if(issue==='table')o.inventory[item('crafting_table')]=1;
    if(issue==='enough')o.inventory[item('oak_planks')]=4;
    if(issue==='wood')o.inventory[item('spruce_log')]=1;
    if(issue==='no string')o.inventory[item('string')]=0;
    if(issue==='unloaded'){
      const read=c.world.blockAt;
      c.world.blockAt=p=>key(p)===key({...q,y:67})?null:read(p);
    }
    const supplies=createTravelSupplies({client:c,resourceFactory});
    const next=()=>supplies.react(o,{allowSnow:true,stocking:issue!=='ordinary travel'})?.action;
    const action=next();
    if(issue==='none'){
      assert.deepEqual(action,{skill:'dig',args:{...q,block:item('oak_planks')}});
      supplies.recordResult({outcome:'failure'},action);
      assert.notEqual(next()?.skill,'dig');
    }else assert.notEqual(action?.skill,'dig',issue);
  }
});

test('a missing bow string can justify one short daylight approach to an isolated spider',()=>{
  for(const gap of [9,17]){
    let now=0;
    const {c,o,resourceFactory}=site(),supply=createTravelSupplies({client:c,resourceFactory,clock:()=>now});
    const spider={name:'spider',hostile:true,id:'12',visible:true,position:{x:gap+.5,y:64,z:.5}};
    Object.assign(o.inventory,{[item('iron_sword')]:1,[item('shield')]:1,[item('bread')]:12,
      [item('feather')]:8,[item('string')]:1});
    o.equipment={chest:{item:item('iron_chestplate')}};
    o.entities=[spider];o.time.timeOfDay=400;
    const react=()=>supply.react(o,{allowSnow:true})?.action;
    const action=react();
    assert.equal(action?.skill,'navigate');
    assert.equal(action.args.excavate,false);
    assert.equal(action.args.bridge,false);
    assert.equal(action.args.sprintJump,false);
    assert.ok(action.args.x>=gap-7&&action.args.x<gap);
    supply.recordResult({outcome:'cancelled'},action);
    assert.equal(react(),undefined);
    now+=30000;
    assert.equal(react()?.skill,'navigate');
    spider.position.x=6;
    assert.equal(react(),undefined,'leave close encounters to defence');
    assert.equal(supply.departure(o).ready,false);
  }
});
test('skip bow string detours through unknown ground or toward risky encounters',()=>{
  for(const issue of ['night','injury','hunger','other threat','player','cave','hidden','named','unknown',
    'no armour','no shield','bow','snow','string','no feathers','out of range','ordinary expedition']){
    const {c,o,resourceFactory}=site(),supply=createTravelSupplies({client:c,resourceFactory});
    const spider={name:'spider',hostile:true,id:'12',visible:true,position:{x:16.5,y:64,z:.5}};
    Object.assign(o.inventory,{[item('iron_sword')]:1,[item('shield')]:1,[item('bread')]:12,[item('feather')]:8,
      [item('iron_chestplate')]:1});
    o.entities=[spider];o.time.timeOfDay=400;
    if(issue==='night')o.time.timeOfDay=12000;
    if(issue==='injury')o.self.health=14;
    if(issue==='hunger')o.self.food=11;
    if(issue==='other threat')o.entities.push({name:'creeper',hostile:true,visible:false,position:{x:29,y:64,z:0}});
    if(issue==='player')o.entities.push({kind:'player',position:{x:27,y:64,z:0}});
    if(issue==='cave')spider.name='cave_spider';
    if(issue==='hidden')spider.visible=false;
    if(issue==='named')spider.named=true;
    if(issue==='out of range')spider.position.x=32;
    if(issue==='unknown')c.world.blockAt=p=>p.x===6?null:p.y<64?rock:air;
    if(issue!=='no armour')o.equipment={chest:{name:'iron_chestplate'}};
    if(issue==='no shield')delete o.inventory[item('shield')];
    if(issue==='no feathers')delete o.inventory[item('feather')];
    if(issue==='bow')o.inventory[item('bow')]=1;
    if(issue==='snow')o.inventory[item('snowball')]=32;
    if(issue==='string')o.inventory[item('string')]=3;
    assert.notEqual(supply.react(o,{allowSnow:issue!=='ordinary expedition'})?.action?.skill,'navigate',issue);
  }
});

test('well provisioned explorers skip remote chickens once they have enough feather batches',()=>{
  const {o,c,resourceFactory}=site();
  const supply=createTravelSupplies({client:c,resourceFactory});
  Object.assign(o.inventory,{'minecraft:iron_sword':1,'minecraft:bread':16,'minecraft:feather':7,'minecraft:arrow':4});
  o.entities.push({id:29,name:'chicken',position:{x:30,y:64,z:4}});
  assert.equal(supply.react(o,{allowSnow:true}),null);
  o.inventory[item('feather')]=6;
  assert.equal(supply.react(o,{allowSnow:true})?.action?.skill,'navigate');
});

test('defer optional hunts while a nearby creeper follows behind foliage or interrupts a pursuit',()=>{
  const {o,c,resourceFactory}=site();
  let now=0;
  const supply=createTravelSupplies({client:c,resourceFactory,clock:()=>now});
  Object.assign(o.inventory,{[item('iron_sword')]:1,[item('bread')]:16});
  const mob={id:52,name:'creeper',hostile:true,visible:false,position:{x:9,y:65,z:1}};
  o.entities=[mob,{id:53,name:'chicken',position:{x:29,y:64,z:5}}];
  const seek=()=>supply.react(o,{allowSnow:true})?.action;
  assert.equal(seek(),undefined);
  mob.position.y=37;
  now+=1000;
  assert.equal(seek(),undefined,'briefly losing sight does not mean the pursuit has ended');
  now+=10000;
  const action=seek();
  assert.equal(action.skill,'navigate','a different cave is not a permanent surface hazard');
  supply.recordResult({outcome:'cancelled'},action);
  o.entities.push({id:54,name:'chicken',position:{x:18,y:64,z:22}});
  now+=1200;
  assert.equal(seek(),undefined);
  now+=10000;
  assert.equal(seek().skill,'navigate');
});

test('before dusk a well-fed traveller can finish a matching wool set without chasing unsuitable sheep',()=>{
  const {o,c,resourceFactory}=site();
  Object.assign(o.inventory,{[item('iron_sword')]:1,[item('bread')]:16,[item('white_wool')]:2,[item('black_wool')]:1});
  o.time.timeOfDay=8300;
  const sheep={name:'sheep',id:10,woolColor:0,sheared:false,visible:false,position:{x:40,y:64,z:3}};
  const approach=(extra={})=>{
    o.entities=[{...sheep,...extra}];
    return createTravelSupplies({client:c,resourceFactory}).react(o,{allowSnow:true})?.action;
  };
  for(const invalid of [{woolColor:15},{sheared:true},{woolColor:null},{isBaby:true},{named:true},{kind:'player'}])
    assert.equal(approach(invalid),undefined);
  const plan=approach();
  assert.equal(plan?.skill,'navigate');
  assert.equal(plan.args.x,40);
  assert.equal(plan.args.excavate,false);
  o.time.timeOfDay=11500;
  assert.equal(approach(),undefined);
  o.time.timeOfDay=9500;
  o.inventory[item('black_bed')]=1;
  assert.equal(approach(),undefined);
  delete o.inventory[item('black_bed')];
  o.inventory[item('white_wool')]=3;
  assert.equal(approach(),undefined);
  o.inventory[item('white_wool')]=2;
  o.world={sampledBlocks:[{name:'minecraft:orange_bed',position:{x:4,y:64,z:1}}]};
  assert.equal(approach(),undefined);
  o.world.sampledBlocks[0].position.x=86;
  assert.equal(approach()?.skill,'navigate');
});

test('a flock cannot keep diverting a well-fed traveller without a confirmed gain',()=>{
  const {o,c,resourceFactory}=site();
  let now=1;
  const supply=createTravelSupplies({client:c,resourceFactory,clock:()=>now});
  Object.assign(o.inventory,{[item('iron_sword')]:1,[item('bread')]:16,[item('feather')]:2,[item('arrow')]:1});
  for(let i=0;i<9;i++)o.entities.push({id:10+i,name:'chicken',visible:false,position:{x:22+i,y:64,z:4}});
  const seek=()=>{
    const step=supply.react(o,{allowSnow:true});
    if(step?.action)supply.recordResult({outcome:'success'},step.action);
    now+=7000;
    return step?.action?.skill;
  };
  assert.deepEqual([seek(),seek(),seek()],['navigate','navigate','navigate']);
  assert.equal(seek(),undefined);
  o.inventory[item('feather')]++;
  assert.equal(seek(),'navigate','a verified gain reopens the pursuit budget');
  seek();seek();
  assert.equal(seek(),undefined);
  now+=60000;
  assert.equal(seek(),'navigate','do not blacklist all animals forever');
});

test('a sword expedition can combine snowballs with a usable bow, but loose arrows never count',()=>{
  const {o,c,blocks,resourceFactory}=site();
  o.equipment={chest:{item:item('iron_chestplate'),count:1}};
  Object.assign(o.inventory,{'minecraft:iron_sword':1,'minecraft:iron_pickaxe':1,'minecraft:cobblestone':110,
    'minecraft:bread':15,'minecraft:snowball':8,'minecraft:arrow':24,'minecraft:stone_shovel':1});
  const supply=createTravelSupplies({client:c,resourceFactory});
  blocks.set('1/64/0',{name:'snow'});
  assert.equal(endKit(o).ready,false);
  assert.equal(supply.react(o,{allowSnow:true})?.action?.args?.block,item('snow'));
  o.inventory[item('bow')]=1;
  assert.equal(endKit(o).ready,true);
  assert.equal(supply.react(o,{allowSnow:true}),null,'spend no time collecting more ammunition');
  o.inventory[item('snowball')]=0;
  assert.equal(endKit(o).ready,false);
  o.inventory[item('arrow')]=32;
  assert.equal(endKit(o).ready,true);
  o.inventory[item('iron_sword')]=0;
  assert.equal(endKit(o).ready,false,'the sword is the fallback after crystal clearance');
});

test('a deep crossing with worn stone picks banks a spare before a bed can consume the last wood',()=>{
  const {c,o}=site();c.registry=minecraftData('1.21.1');
  const pick=life=>({name:'stone_pickaxe',type:c.registry.itemsByName.stone_pickaxe.id,count:1,
    raw:{components:[{type:'damage',data:131-life}]}});
  const held=[pick(34),pick(131),pick(124)];c.inventory.items=()=>held;
  Object.assign(o.inventory,{[item('iron_chestplate')]:1,[item('iron_sword')]:1,[item('stone_pickaxe')]:3,
    [item('white_wool')]:3,[item('bread')]:12,[item('cobblestone')]:150,[item('snowball')]:32,
    [item('oak_log')]:2,[item('stick')]:3});
  Object.assign(o.self,{position:{x:204,y:100,z:193},freeInventorySlots:4});
  const portal={x:0,y:-2,z:0};
  assert.deepEqual(endKit(o,c,false,portal).tools,{[item('stone_pickaxe')]:4});
  o.self.freeInventorySlots=1;
  assert.equal(endKit(o,c,false,portal).ready,true);
  o.self.freeInventorySlots=3;
  held.push(pick(131));o.inventory[item('stone_pickaxe')]++;
  assert.equal(endKit(o,c,false,portal).ready,true);
});

test('a distant deep portal calls for the wood to replace picks before leaving the surface',()=>{
  const {c,o,resourceFactory}=site();
  c.registry=minecraftData('1.21.1');
  const stack=name=>({name,type:c.registry.itemsByName[name].id,count:1});
  const held=[stack('iron_pickaxe'),stack('iron_sword')];
  c.inventory.items=()=>held;
  const portal={x:180,y:-8,z:30};
  const kit=()=>createTravelSupplies({client:c,resourceFactory});
  Object.assign(o.inventory,{[item('iron_chestplate')]:1,[item('iron_sword')]:1,[item('iron_pickaxe')]:1,
    [item('snowball')]:32,[item('bread')]:12,[item('cobblestone')]:110});
  o.self.position.y=123;
  assert.equal(kit().departure(o).ready,true);
  assert.equal(kit().departure(o,{x:4,y:70,z:5}).ready,true);
  const policy=kit(),missing=policy.departure(o,portal);
  assert.equal(missing.ready,false);
  assert.deepEqual(missing.tools,{'#logs':2});
  o.inventory[item('stick')]=4;
  assert.deepEqual(policy.departure(o,portal).tools,{'#logs':1});
  o.inventory[item('crafting_table')]=1;
  assert.equal(policy.departure(o,portal).ready,true);
  o.inventory[item('stick')]=0;
  assert.equal(policy.departure(o,portal).ready,true,'stay committed after using supplies');
  assert.equal(kit().departure(o,portal).ready,false);
  o.inventory[item('crafting_table')]=0;
  o.inventory[item('oak_log')]=1;
  o.inventory[item('birch_planks')]=2;
  assert.equal(kit().departure(o,portal).ready,true);
  o.inventory[item('oak_log')]=o.inventory[item('birch_planks')]=0;
  o.inventory[item('warped_stem')]=1;
  o.inventory[item('stripped_birch_wood')]=1;
  assert.equal(kit().departure(o,portal).ready,true,'recognize the same materials as the logs target');
  o.inventory[item('warped_stem')]=o.inventory[item('stripped_birch_wood')]=0;
  o.inventory[item('bamboo_block')]=2;
  assert.deepEqual(kit().departure(o,portal).tools,{'#logs':3});
  o.inventory[item('bamboo_block')]=3;
  assert.equal(kit().departure(o,portal).ready,true);
  o.inventory[item('bamboo_block')]=0;
  held.push(stack('diamond_pickaxe'));o.inventory[item('diamond_pickaxe')]=1;
  assert.equal(kit().departure(o,portal).ready,true);
});

test('the survey forwards the observed portal to the supply planner before committing to its approach',()=>{
  const {c,o,resourceFactory}=site(),portal={x:147,y:-50,z:0};
  c.registry=minecraftData('1.21.1');
  const stack=name=>({name,type:c.registry.itemsByName[name].id,count:1});
  c.inventory.items=()=>[stack('iron_pickaxe'),stack('iron_sword')];
  Object.assign(o.inventory,{[item('iron_chestplate')]:1,[item('iron_sword')]:1,[item('iron_pickaxe')]:1,
    [item('snowball')]:32,[item('bread')]:16,[item('cobblestone')]:110,[item('stick')]:4});
  const controller=createScenario({scenario:{schemaVersion:1,name:'Long descent',steps:[
    {id:'search',type:'stronghold'},{id:'fight',type:'dragon'}]},
    catalog:catalogFromMinecraftData(c.registry),getBlock:c.world.blockAt,resourceFactory,
    village:createFletcherSupply({client:c,resourceFactory}),travelSupplies:createTravelSupplies({client:c,resourceFactory}),
    portalSurvey:{exportMemory:()=>({index:0,portal}),react:()=>({action:{skill:'navigate',args:portal}})}});
  assert.deepEqual(controller.reactor.react(o).action,{skill:'plan',args:{'#logs':1}});
  o.inventory[item('oak_log')]=1;
  assert.equal(controller.reactor.react(o).action?.skill,'navigate');
});

test('a broken skeleton bow cannot qualify the kit and a replacement must exceed the owned count',()=>{
  const {o,c,resourceFactory}=site();
  c.registry=minecraftData('1.21.1');
  const bow=c.registry.itemsByName.bow;
  const damaged=n=>({name:'bow',type:bow.id,count:1,raw:{components:[{type:'damage',data:bow.maxDurability-n}]}});
  const held=[damaged(0),{name:'iron_pickaxe',type:c.registry.itemsByName.iron_pickaxe.id,count:1}];
  c.inventory.items=()=>held;
  const supplies=createTravelSupplies({client:c,resourceFactory});
  Object.assign(o.inventory,{'minecraft:iron_chestplate':1,'minecraft:iron_sword':1,'minecraft:iron_pickaxe':1,
    'minecraft:bow':1,'minecraft:arrow':32,'minecraft:string':3,'minecraft:bread':16,'minecraft:cobblestone':110});
  assert.equal(supplies.departure(o).ready,false);
  assert.deepEqual(supplies.react(o,{allowSnow:true}).action?.args,{'minecraft:bow':2});
  held[0]=damaged(9);
  o.inventory[item('snowball')]=22;
  assert.equal(endKit(o,c).ready,false);
  o.inventory[item('snowball')]=23;
  assert.equal(endKit(o,c).ready,true);
  o.inventory[item('snowball')]=0;
  held.push(damaged(23));
  o.inventory[item('bow')]=2;
  assert.equal(supplies.departure(o).ready,true);
});

test('legacy NBT and modern components both prevent departure with spent tools and a spent bow',()=>{
  for(const version of ['1.16.5','1.20.4','1.21.1']){
    const {o,c,resourceFactory}=site();
    c.registry=minecraftData(version);
    const tool=(name,n)=>{
      const {id,maxDurability}=c.registry.itemsByName[name],damage=maxDurability-n;
      const raw=version==='1.21.1'?{components:[{type:'damage',data:damage}]}:
        {nbtData:{type:'compound',name:'',value:{Damage:{type:'int',value:damage}}}};
      return {type:id,name,count:1,raw};
    };
    const held=[tool('bow',2),tool('iron_sword',6),tool('iron_pickaxe',2),tool('stone_pickaxe',3)];
    c.inventory.items=()=>held;
    Object.assign(o.inventory,{'minecraft:bow':1,'minecraft:arrow':32,'minecraft:iron_sword':1,'minecraft:bread':16,
      'minecraft:iron_chestplate':1,'minecraft:cobblestone':130,'minecraft:iron_pickaxe':1,'minecraft:stone_pickaxe':1});
    const supplies=createTravelSupplies({client:c,resourceFactory});
    const kit=supplies.departure(o);
    assert.equal(kit.weapon,null,version);
    assert.deepEqual(kit.tools,{[item('iron_sword')]:2,[item('stone_pickaxe')]:3},version);
    assert.equal(kit.ready,false);
    held[0]=tool('bow',32);
    held.push(tool('iron_sword',190),tool('stone_pickaxe',131),tool('stone_pickaxe',120));
    o.inventory[item('iron_sword')]++;
    o.inventory[item('stone_pickaxe')]+=2;
    assert.equal(supplies.departure(o).ready,true,version);
  }
});

test('a fletcher can replace a worn bow without buying redundant arrows',()=>{
  const {o,c,resourceFactory}=site();
  c.registry=minecraftData('1.21.1');
  const bow=c.registry.itemsByName.bow;
  c.inventory.items=()=>[{name:'bow',type:bow.id,raw:{components:[{type:'damage',data:bow.maxDurability-1}]}}];
  c.entities.set('31',{id:'31',position:{x:1.5,y:64,z:.5},name:'villager',metadata:{villager_data:{villagerProfession:7}}});
  const scenario={schemaVersion:1,name:'Buying a replacement',steps:[
    {id:'search',type:'stronghold'},{id:'fight',type:'dragon'}]};
  c.world.findBlocks=async()=>({blocks:[]});c.world.minY=-64;c.world.height=384;
  const controller=createScenario({scenario,catalog:catalogFromMinecraftData(c.registry),getBlock:c.world.blockAt,
    village:createFletcherSupply({client:c,resourceFactory}),travelSupplies:createTravelSupplies({client:c,resourceFactory}),
    portalSurvey:createPortalSurvey({client:c})});
  Object.assign(o.inventory,{'minecraft:bow':1,'minecraft:arrow':32,'minecraft:emerald':3,'minecraft:cobblestone':0});
  const decision=controller.reactor.react(o);
  assert.equal(decision.action?.args?.receive,item('bow'));
});

test('return to the survey instead of buying extra arrows once the battle kit is covered',()=>{
  const {o,c,resourceFactory}=site();
  const scenario={schemaVersion:1,name:'Supply check',steps:[
    {id:'search',type:'stronghold'},{id:'fight',type:'dragon'}]};
  const npc={id:'31',position:{x:1.5,y:64,z:.5},name:'villager',metadata:{villager_data:{villagerProfession:7}}};
  c.entities.set(npc.id,npc);
  c.world.findBlocks=async()=>({blocks:[]});
  c.world.minY=-64;
  c.world.height=384;
  const controller=createScenario({scenario,catalog:catalogFromMinecraftData(minecraftData('1.21.1')),getBlock:c.world.blockAt,
    village:createFletcherSupply({client:c,resourceFactory}),travelSupplies:createTravelSupplies({client:c,resourceFactory}),
    portalSurvey:createPortalSurvey({client:c})});
  Object.assign(o.inventory,{'minecraft:bow':1,'minecraft:arrow':16,'minecraft:emerald':1,'minecraft:iron_sword':1});
  assert.equal(controller.reactor.react(o).action?.skill,'tradeVillager');
  o.inventory[item('arrow')]=32;
  assert.equal(controller.reactor.react(o).action?.skill,'navigate');
});

test('observe a complete portal while food preparation has the next action',async()=>{
  const {o,c,resourceFactory,blocks}=site();
  const center={x:38,y:14,z:21};
  for(let dx=-1;dx<=1;dx++)for(let dz=-1;dz<=1;dz++){
    blocks.set(key({x:center.x+dx,y:center.y,z:center.z+dz}),{...air,name:'end_portal'});
  }
  let searches=0;
  c.world.findBlocks=async ({names})=>{
    if(!names.includes('end_portal'))return {blocks:[]};
    searches++;
    return {blocks:[{name:item('end_portal'),position:center}]};
  };
  const survey=createPortalSurvey({client:c,clock:()=>1000});
  const controller=createScenario({scenario:{schemaVersion:1,name:'Observation',steps:[
    {id:'search',type:'stronghold'},{id:'fight',type:'dragon'}]},
    catalog:catalogFromMinecraftData(minecraftData('1.21.1')),getBlock:c.world.blockAt,
    village:createFletcherSupply({client:c,resourceFactory}),travelSupplies:createTravelSupplies({client:c,resourceFactory}),
    portalSurvey:survey});
  o.inventory[item('beef')]=3;
  const start=survey.exportMemory().index;
  for(let n=0;n<3;n++)assert.deepEqual(controller.reactor.react(o).action?.args,{'minecraft:cooked_beef':2});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(searches,1);
  assert.deepEqual(survey.exportMemory(),{index:start,portal:center});
  blocks.set(key(center),rock);
  controller.reactor.react(o);
  assert.equal(survey.exportMemory().portal,null);
});

test('the first Nether crossing cooks carried reserves before leaving the overworld but never on a recovery run',()=>{
  const {o,c,resourceFactory,blocks}=site();
  const p={x:1,y:64,z:0},portal={position:p,name:item('nether_portal')};
  blocks.set(key(p),{name:'nether_portal'});o.world={sampledBlocks:[portal]};
  const controller=createScenario({scenario:{schemaVersion:1,name:'Survey',steps:[
    {id:'go',type:'travel',dimension:item('the_nether')},
    {id:'mine',type:'netherResources',targets:{[item('quartz')]:2}}]},
    catalog:catalogFromMinecraftData(minecraftData('1.21.1')),getBlock:c.world.blockAt,resourceFactory,
    travelSupplies:createTravelSupplies({client:c,resourceFactory}),portalSurvey:{observe:()=>{}}});
  Object.assign(o.inventory,{[item('cooked_beef')]:4,[item('chicken')]:3,[item('beef')]:2,[item('oak_log')]:3});
  assert.deepEqual(controller.reactor.react(o).action?.args,{[item('cooked_chicken')]:2});
  o.inventory[item('cooked_chicken')]=2;o.inventory[item('chicken')]=1;
  assert.deepEqual(controller.reactor.react(o).action?.args,{[item('cooked_beef')]:6});
  o.inventory[item('cooked_beef')]=6;o.inventory[item('beef')]=0;
  assert.deepEqual(controller.reactor.react(o).action?.args,{[item('cooked_chicken')]:3});
  o.inventory[item('cooked_chicken')]=3;o.inventory[item('chicken')]=0;
  assert.equal(controller.reactor.react(o).action?.skill,'enterPortal');
  controller.reactor.react({...o,dimension:item('the_nether'),world:{sampledBlocks:[]}});
  o.inventory[item('chicken')]=3;o.inventory[item('cooked_chicken')]=0;
  assert.equal(controller.reactor.react(o).action?.skill,'enterPortal');
});

test('an obsidian scout cooks carried meat and remembers a portal without abandoning the Nether route',()=>{
  const {o,c,resourceFactory}=site();
  const ore=item('obsidian');
  let observations=0;
  const controller=createScenario({scenario:{schemaVersion:1,name:'Prospecting',steps:[
    {id:'frame-stock',type:'resources',targets:{[ore]:10}},{id:'search',type:'stronghold'},{id:'fight',type:'dragon'}]},
    catalog:catalogFromMinecraftData(minecraftData('1.21.1')),getBlock:c.world.blockAt,resourceFactory,
    travelSupplies:createTravelSupplies({client:c,resourceFactory}),
    portalSurvey:{observe:()=>observations++,exportMemory:()=>({index:0,portal:null})}});
  Object.assign(o.inventory,{[item('mutton')]:5,[item('string')]:3,[item('feather')]:4,
    [item('gravel')]:1,[item('birch_log')]:3});
  assert.deepEqual(controller.reactor.react(o).action?.args,{[item('cooked_mutton')]:2});
  assert.equal(observations,1);
  assert.equal(controller.snapshot().current,'frame-stock');
  o.inventory[item('cooked_mutton')]=4;
  assert.deepEqual(controller.reactor.react(o).action?.args,{[ore]:10});
  o.inventory[item('cooked_mutton')]=3;
  assert.deepEqual(controller.reactor.react(o).action?.args,{[ore]:10},'one meal must not trigger construction of another furnace');
  o.inventory[item('cooked_mutton')]=1;
  assert.deepEqual(controller.reactor.react(o).action?.args,{[item('cooked_mutton')]:3});
  o.inventory[item('cooked_mutton')]=0;
  o.entities.push({name:'skeleton',hostile:true,position:{x:3,y:64,z:0}});
  assert.deepEqual(controller.reactor.react(o).action?.args,{[ore]:10});
  o.entities[0].visible=false;
  o.entities[0].position.x=14;
  assert.deepEqual(controller.reactor.react(o).action?.args,{[ore]:10},'avoid a long furnace operation beside a hidden mob on this slope');
  o.entities[0].position.y=31;
  assert.deepEqual(controller.reactor.react(o).action?.args,{[item('cooked_mutton')]:2});
});

test('snow scouting approaches a distant patch, then rechecks the source and its support before harvesting',async()=>{
  const {o,c,blocks,resourceFactory}=site();
  const q={x:18,y:64,z:0};
  blocks.set(key(q),{...rock,name:'snow_block'});
  blocks.set('0/63/0',{...rock,name:'snow_block'});
  o.inventory[item('stone_shovel')]=1;
  o.inventory[item('bread')]=16;
  c.world.findBlocks=async ({names})=>({blocks:names.includes('snow_block')?
    [{name:item('snow_block'),position:q}]:[]});
  const supply=createTravelSupplies({client:c,resourceFactory});
  const react=()=>supply.react(o,{allowSnow:true})?.action;
  assert.equal(react(),undefined,'never remove the support under the player');
  await new Promise(resolve=>setImmediate(resolve));
  const approach=react();
  assert.equal(approach?.skill,'navigate');
  assert.ok(approach.args.x>0);
  o.self.position=c.state.position={x:16.5,y:64,z:.5};
  assert.equal(react()?.args.block,item('snow_block'));
  blocks.set('18/63/0',water);
  assert.equal(react(),undefined,'do not undermine the bank');
  blocks.set('18/63/0',rock);
  blocks.set(key(q),{...rock,name:'powder_snow'});
  assert.equal(react(),undefined,'ignore a stale observation of solid snow');
});

test('stocking a known portal can lead to a distant snowfield above or below the current elevation',async()=>{
  for(const issue of ['above','below','scouting','isolated','fresh threat']){
    const {o,c,blocks,resourceFactory}=site();
    const y=issue==='below'?10:128;
    const snow=Array.from({length:issue==='isolated'?1:12},(_,i)=>
      ({name:item('snow_block'),position:{x:152+i,y,z:0}}));
    for(const {position:q} of snow){
      blocks.set(key(q),{...rock,name:'snow_block'});
      blocks.set(key({...q,y:y-1}),rock);
      blocks.set(key({...q,y:y+1}),air);
    }
    Object.assign(o.inventory,{[item('stone_shovel')]:1,[item('bread')]:16,[item('stick')]:8});
    c.world.findBlocks=async({names,radius})=>({blocks:names.includes('snow_block')?
      snow.filter(({position:q})=>Math.hypot(q.x,q.y-64)<radius):[]});
    const supply=createTravelSupplies({client:c,resourceFactory});
    const next=()=>supply.react(o,{allowSnow:true,stocking:issue!=='scouting'})?.action;
    assert.equal(next(),undefined);
    await new Promise(resolve=>setImmediate(resolve));
    if(issue==='fresh threat')o.entities.push({name:'creeper',hostile:true,position:{x:157,y,z:1}});
    const a=next();
    if(['above','below'].includes(issue)){
      assert.equal(a?.skill,'navigate',issue);
      assert.ok(a.args.x>0&&a.args.y===64);
    }else assert.equal(a,undefined,issue);
  }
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
