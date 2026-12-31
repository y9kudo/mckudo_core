import test from 'node:test';
import assert from 'node:assert/strict';
import {createScenario,createCatalog} from '../overmindmc.js';
import {recordHomeTrail,homeReturnWaypoint,hasOpenSky} from '../src/home-route.js';
test('fractional feet on a mine hairpin cannot reselect the current waypoint',()=>{
  const trail=[[-245,-302],[-245,-301],[-245,-300],[-245,-299],[-245,-298],[-244,-298],[-244,-299],[-243,-299]]
    .map(([x,z])=>({x,y:37,z}));
  const feet={x:-244.4129,y:37,z:-298.50001};
  assert.deepEqual(homeReturnWaypoint(trail,feet,trail[0]),trail[0]);
  assert.deepEqual(homeReturnWaypoint(trail,{...feet,x:-243.57},trail[0]),trail[3]);
});
test('a return skips an old waypoint whose support disappeared',()=>{
  const trail=Array.from({length:6},(_,i)=>({x:i,y:72-i,z:0}));
  const read=p=>p.y<72-p.x&&p.x!==2?{name:'stone',boundingBox:'block'}:{name:'air',boundingBox:'empty'};
  assert.deepEqual(homeReturnWaypoint(trail,trail[5],trail[0]),trail[2]);
  assert.deepEqual(homeReturnWaypoint(trail,trail[5],trail[0],read),trail[1]);
});
const catalog=createCatalog({version:'test',items:[],blocks:[],recipes:[]}),definition={schemaVersion:1,name:'Shelter',steps:[{id:'shelter',type:'shelter'}]};
test('doorstep repair is opt-in and restricted to exposed soil and empty support in a started shelter',()=>{
  const origin={x:2,y:64,z:2},shelters=[{origin,wood:'oak',id:'shelter'}];
  const air={name:'air',boundingBox:'empty',shapes:[]};
  let floor='air',entrance='grass_block';
  const getBlock=p=>{
    const name=p.x===3&&p.z===1&&p.y===64?entrance:p.x===3&&p.z===1&&p.y===63?floor:
      p.x===2&&p.z===2&&p.y===64?'oak_planks':p.y<64?'stone':'air';
    return name==='air'?air:{name,boundingBox:'block',shapes:[[0,0,0,1,1,1]]};
  };
  const make=flag=>{
    const scenario=structuredClone(definition);
    if(flag!==undefined)scenario.steps[0].repairEntrance=flag;
    return createScenario({catalog,scenario,getBlock,memory:{schemaVersion:1,definition:scenario,completed:[],shelters,portals:[]}});
  };
  const o={dimension:'minecraft:overworld',self:{position:{x:5,y:64,z:3}},inventory:{'minecraft:oak_planks':64,'minecraft:oak_door':1,'minecraft:dirt':2}};
  assert.notEqual(make().reactor.react(o).action?.skill,'dig');
  assert.throws(()=>make('yes'),/repairEntrance/);
  const c=make(true);
  assert.deepEqual(c.reactor.react(o).action,{skill:'dig',args:{x:3,y:64,z:1,block:'minecraft:grass_block',dropRequired:false}});
  entrance='air';
  assert.deepEqual(c.reactor.react(o).action,{skill:'place',args:{x:3,y:63,z:1,block:'minecraft:dirt'}});
  floor='dirt';entrance='chest';
  assert.equal(c.reactor.react(o).action,null);
  entrance='air';
  assert.equal(c.reactor.react(o).action.args.block,'minecraft:oak_planks');
});
test('a partially built shelter keeps its site across a reconnect and leaves the doorway clear for the builder',()=>{
  const placed=new Map(), getBlock=p=>placed.get([p.x,p.y,p.z].join())||
    (p.y<64?{name:'stone',boundingBox:'block',shapes:[[0,0,0,1,1,1]]}:{name:'air',boundingBox:'empty',shapes:[]});
  const navigationFactory=step=>({react:o=>['x','y','z'].every(k=>Math.floor(o.self.position[k])===step.position[k])?
    null:{action:{skill:'navigate',args:step.position}}});
  const options={catalog,scenario:definition,getBlock,navigationFactory};
  const o={dimension:'minecraft:overworld',self:{position:{x:0,y:64,z:0}},inventory:{'minecraft:birch_planks':70,'minecraft:birch_door':1}};
  const build=createScenario(options);
  function put(a){
    assert.equal(a.skill,'place');
    const {x,y,z,block}=a.args;
    placed.set([x,y,z].join(),{name:block.slice(10),boundingBox:'block',shapes:[[0,0,0,1,1,1]]});
  }
  put(build.reactor.react(o).action);
  const memory=build.exportMemory();
  assert.deepEqual(memory.shelters,[{id:'shelter',origin:{x:-1,y:64,z:-2},wood:'birch'}]);
  assert.throws(()=>createScenario({...options,memory:{...memory,shelters:[{...memory.shelters[0],wood:'../bad'}]}}),/shelter/i);
  const resume=createScenario({...options,memory});
  o.self.position={x:3,y:64,z:1};
  assert.deepEqual(resume.reactor.react(o).action,{skill:'navigate',args:{x:0,y:64,z:0}});
  o.self.position={x:0,y:64,z:0};
  for(let i=1;i<40;i++)put(resume.reactor.react(o).action);
  assert.deepEqual(resume.reactor.react(o).action,{skill:'navigate',args:{x:0,y:64,z:-3}});
  o.self.position={x:0,y:64,z:-3};
  assert.equal(resume.reactor.react(o).action.args.block,'minecraft:birch_door');
});
test('shelter preparation returns from a deep mine to its observed origin and forwards navigation results',()=>{
  let requested,recorded;const anchor={x:3,y:70,z:4};
  const c=createScenario({scenario:definition,catalog,getBlock:()=>null,memory:{schemaVersion:1,definition,completed:[],portals:[],homeAnchor:anchor},navigationFactory:step=>{requested=step;return {react:()=>({action:{skill:'navigate',args:step.position},reason:'Planning return.'}),recordResult:r=>{recorded=r;}};}});
  const decision=c.reactor.react({dimension:'minecraft:overworld',self:{position:{x:10,y:30,z:4}},inventory:{}});
  assert.equal(decision.action.skill,'navigate');assert.deepEqual(requested.position,anchor);assert.equal(requested.excavate,true);assert.equal(requested.bridge,false);
  c.recordResult({outcome:'success'},decision.action);assert.equal(recorded.outcome,'success');assert.deepEqual(c.exportMemory().homeAnchor,anchor);
  assert.throws(()=>createScenario({scenario:definition,catalog,memory:{schemaVersion:1,definition,completed:[],portals:[],homeAnchor:{x:0,y:NaN,z:0}}}),/anchor/);
});
test('a fresh scenario records its first Overworld observation as the persistent home anchor',()=>{
  const c=createScenario({scenario:{schemaVersion:1,name:'Wait',steps:[{id:'collect',type:'collect',item:'minecraft:stone',count:1}]},catalog});
  c.reactor.react({dimension:'minecraft:overworld',self:{position:{x:2.8,y:65,z:-.1}},inventory:{},drops:[]});
  assert.deepEqual(c.exportMemory().homeAnchor,{x:2,y:65,z:-1});
});
test('home corridors erase loops, rejoin after a displacement and reverse through short known segments',()=>{
  const trail=[];for(let i=0;i<8;i++)recordHomeTrail(trail,{x:i,y:70-i,z:0});
  assert.deepEqual(homeReturnWaypoint(trail,{x:7,y:63,z:0},{}),{x:4,y:66,z:0});
  assert.deepEqual(homeReturnWaypoint(trail,{x:30,y:63,z:0},{}),{x:7,y:63,z:0});
  recordHomeTrail(trail,{x:2,y:68,z:0});assert.equal(trail.length,3);
  const c=createScenario({scenario:definition,catalog,getBlock:()=>null,memory:{schemaVersion:1,definition,completed:[],portals:[],homeAnchor:{x:0,y:70,z:0},homeTrail:trail},navigationFactory:step=>({react:()=>({action:{skill:'navigate',args:{...step.position,excavate:step.excavate}}})})});
  assert.equal(c.reactor.react({dimension:'minecraft:overworld',self:{position:{x:2,y:60,z:0}},inventory:{}}).action.args.excavate,false);
});
test('an obstructed return segment tries walking first, then requests protected route excavation',()=>{
  const modes=[];
  const c=createScenario({scenario:definition,catalog,getBlock:()=>null,memory:{schemaVersion:1,definition,completed:[],portals:[],homeAnchor:{x:0,y:70,z:0},homeTrail:[{x:0,y:70,z:0},{x:3,y:65,z:0}]},navigationFactory:step=>{modes.push(step.excavate);return {snapshot:()=>({status:step.excavate?'ready':'blocked'}),react:()=>({action:{skill:'navigate',args:{...step.position,excavate:step.excavate}}})};}});
  const decision=c.reactor.react({dimension:'minecraft:overworld',self:{position:{x:3,y:60,z:0}},inventory:{}});
  assert.deepEqual(modes,[false,true]);assert.equal(decision.action.args.excavate,true);
});
test('known open sky accepts natural canopy but rejects roofs and unloaded cells',()=>{
  const position={x:1,y:30,z:2};
  assert.equal(hasOpenSky({position,maxY:40,getBlock:p=>({name:p.y===33?'spruce_leaves':'air'})}),true);
  assert.equal(hasOpenSky({position,maxY:40,getBlock:p=>p.y===33?null:{name:'air'}}),false);
  assert.equal(hasOpenSky({position,maxY:40,getBlock:p=>({name:p.y===33?'stone':'air'})}),false);
});
