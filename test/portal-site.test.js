import test from 'node:test';
import assert from 'node:assert/strict';
import {createScenario,createCatalog} from '../overmindmc.js';
import {findPortalSite} from '../src/portal-site.js';
import {createTerrainTraveller} from '../src/terrain-traveller.js';

const catalog=createCatalog({version:'test',items:[],blocks:[],recipes:[]});
const floor={name:'stone',boundingBox:'block',shapes:[[0,0,0,1,1,1]]};
const air={name:'air',boundingBox:'empty',shapes:[]};
const position={x:1.6,y:69,z:.5};
const support=p=>p.x===-4&&p.z>=0&&p.z<=3||p.x===-3&&[1,2].includes(p.z);
const getBlock=p=>p.y===66&&support(p)?floor:air;
const definition={schemaVersion:1,name:'End journey',steps:[{id:'gate',type:'netherPortal',compact:true}]};
const observation={self:{position},dimension:'minecraft:overworld',
  inventory:{'minecraft:cobblestone':4,'minecraft:obsidian':10,'minecraft:flint_and_steel':1}};

test('look for a level portal footprint behind the player at a different elevation, respecting explicit axes',()=>{
  const site=findPortalSite({position,getBlock});
  assert.deepEqual(site.origin,{x:-4,y:67,z:0});
  assert.equal(site.axis,'z');
  assert.equal(findPortalSite({position,getBlock,axis:'x'}),null);
  assert.equal(findPortalSite({position,getBlock:p=>p.x===-4&&p.y===70?null:getBlock(p)}),null);
  assert.equal(findPortalSite({position,getBlock:p=>p.x===-3?air:getBlock(p)}),null);
  assert.equal(findPortalSite({position,getBlock:p=>getBlock(p)===floor?{...floor,name:'oak_leaves'}:air}),null);
});

test('a compact portal keeps its axis and partial frame after reconnecting',()=>{
  const first=createScenario({catalog,scenario:definition,getBlock});
  assert.deepEqual(first.reactor.react(observation).action,{skill:'place',args:{block:'minecraft:cobblestone',x:-4,y:67,z:0}});
  const memory=first.exportMemory();
  const resume=createScenario({catalog,scenario:definition,memory,getBlock:p=>p.x===-4&&p.z===0&&p.y===67?{...floor,name:'cobblestone'}:getBlock(p)});
  assert.deepEqual(resume.reactor.react(observation).action,{skill:'place',args:{block:'minecraft:obsidian',x:-4,y:67,z:1}});
  assert.throws(()=>createScenario({catalog,scenario:definition,memory:{...memory,portalSites:[{...memory.portalSites[0],axis:'y'}]}}),/portal/i);
});

test('a confirmed self-built portal uses the saved pad and only falls back after a blocked walk',()=>{
  const scenario=structuredClone(definition),dimension=observation.dimension;
  scenario.steps.push({id:'visit',type:'travel',dimension:'minecraft:the_nether'});
  const portal={name:'minecraft:nether_portal',position:{x:-4,y:68,z:1},dimension};
  const memory={schemaVersion:1,definition:scenario,completed:['gate'],portals:[portal],
    portalSites:[{id:'gate',origin:{x:-4,y:67,z:0},axis:'z',dimension}]};
  const attempts=[];
  const navigationFactory=step=>{
    attempts.push(step);
    return {react:()=>step.excavate?{action:{skill:'navigate',args:step.position}}:{action:null},
      snapshot:()=>({status:'blocked'})};
  };
  const c=createScenario({catalog,scenario,memory,navigationFactory,getBlock:p=>
    p.x===-4&&p.y===68&&p.z===1?{name:'nether_portal'}:getBlock(p)});
  const away={...observation,self:{position:{x:30.5,y:76,z:.5}}};
  assert.deepEqual(c.reactor.react(away).action.args,{x:-3,y:67,z:1});
  assert.deepEqual(attempts.map(a=>[a.bridge,a.excavate]),[[false,false],[false,true]]);
  assert.equal(c.reactor.react({...observation,self:{position:{x:-2.5,y:67,z:1.5}}}).action.skill,'enterPortal');
});

test('explicit frame placement keeps the requested origin and axis',()=>{
  const scenario=structuredClone(definition);
  Object.assign(scenario.steps[0],{origin:{x:2,y:77,z:4},axis:'z'});
  const c=createScenario({catalog,scenario,getBlock:()=>air});
  assert.deepEqual(c.reactor.react(observation).action.args,{x:2,y:77,z:4,block:'minecraft:cobblestone'});
});

test('a low mining tunnel with no portal footprint triggers a protected climb until there is room',()=>{
  const stone={...floor,diggable:true,hardness:1.5};
  const mined=new Set(),key=p=>[p.x,p.y,p.z].join('/');
  const read=p=>p.y>73||mined.has(key(p))||p.x===1&&p.z>=-2&&p.z<=2&&[69,70].includes(p.y)?air:stone;
  const client={state:{position,dimension:observation.dimension,onGround:true},world:{blockAt:read},
    registry:{blocksByName:{}},inventory:{items:()=>[]}};
  const portalTraveller=createTerrainTraveller({client});
  const c=createScenario({catalog,scenario:definition,getBlock:read,portalTraveller,
    explorationPlanner:{poll:()=>({status:'planned',target:{x:1,y:69,z:2},reason:'Walk down the tunnel.'})}});
  const o={...observation,self:{position:{...position},health:20,food:20,onGround:true}};
  let cuts=0;
  for(let k=0;k<26;k++){
    const a=c.reactor.react(o).action;
    if(a?.skill==='place')break;
    if(a?.skill==='dig'){
      const p=a.args;
      assert.equal(read(p),stone);
      assert.ok(p.y>=o.self.position.y);
      mined.add(key(p));
      cuts++;
    }else{
      assert.equal(a?.skill,'navigate');
      const {x,y,z}=a.args;
      assert.equal(read({x,y,z}),air);
      assert.equal(read({x,y:y-1,z}),stone);
      client.state.position=o.self.position={x:x+.5,y,z:z+.5};
    }
    c.recordResult({outcome:'success'},a);
  }
  assert.ok(cuts>0,'leave a two-block tunnel without shuttling between its endpoints');
  assert.equal(c.exportMemory().portalSites[0]?.origin.y,74);
});

test('reach a level portal work area before placing blocks across a cave wall',()=>{
  const attempts=[],outcomes=[];
  const navigationFactory=step=>{
    attempts.push(step);
    return {snapshot:()=>({status:step.excavate?'ready':'blocked'}),
      react:()=>step.excavate?{action:{skill:'navigate',args:{...step.position,excavate:true}}}:{action:null},
      recordResult:r=>outcomes.push(r.outcome)};
  };
  const c=createScenario({catalog,scenario:definition,getBlock,navigationFactory});
  const plan=c.reactor.react(observation);
  assert.equal(plan.action.skill,'navigate');
  assert.deepEqual(attempts.map(s=>s.excavate),[false,true]);
  assert.deepEqual(attempts[0].position,{x:-3,y:67,z:1});
  assert.ok(attempts.every(s=>s.bridge===false&&s.range===0));
  c.recordResult({outcome:'success'},plan.action);
  assert.deepEqual(outcomes,['success']);
  const arrived={...observation,self:{position:{x:-2.5,y:67,z:1.5}}};
  assert.equal(c.reactor.react(arrived).action.skill,'place');
});
test('a bed placed overnight displaces only an unstarted, fully observed automatic portal site',()=>{
  const planned={id:'gate',origin:{x:3,y:69,z:1},axis:'x',dimension:observation.dimension};
  const memory={schemaVersion:1,definition,completed:[],portals:[],portalSites:[planned]};
  const create=other=>createScenario({catalog,scenario:definition,memory,getBlock:p=>{
    if(p.z===1&&p.y===69&&[3,4].includes(p.x))return {...floor,name:'white_bed'};
    if(p.z===1&&p.y===69&&p.x===5)return other;
    return getBlock(p);
  }});
  const fresh=create(air);
  assert.equal(fresh.reactor.react(observation).action,null);
  assert.deepEqual(fresh.exportMemory().portalSites,[]);
  assert.equal(fresh.reactor.react(observation).action?.skill,'place');
  assert.equal(fresh.exportMemory().portalSites[0].origin.x,-4);
  for(const block of [null,{...floor,name:'obsidian'}]){
    const partial=create(block);
    assert.equal(partial.reactor.react(observation).action,null);
    assert.deepEqual(partial.exportMemory().portalSites,[planned]);
  }
});

test('an unreachable empty site is dropped, but a started frame cannot be abandoned on the same failure',()=>{
  const navigationFactory=step=>({snapshot:()=>({status:'blocked'}),react:()=>step.position.y===90?
    {action:{skill:'navigate',args:step.position}}:{action:null,reason:'No route.'}});
  const homeAnchor={x:10,y:90,z:2};
  const memory={schemaVersion:1,definition,homeAnchor,completed:[],portals:[]};
  const empty=createScenario({catalog,scenario:definition,getBlock,navigationFactory,memory});
  empty.reactor.react(observation);
  assert.deepEqual(empty.exportMemory().portalSites,[]);
  assert.deepEqual(empty.reactor.react(observation).action?.args,homeAnchor);
  const start=createScenario({catalog,scenario:definition,getBlock,memory});
  start.reactor.react(observation);
  const begun=start.exportMemory();
  const half=createScenario({catalog,scenario:definition,navigationFactory,memory:begun,
    getBlock:p=>p.x===-4&&p.y===67&&p.z===0?{...floor,name:'cobblestone'}:getBlock(p)});
  half.reactor.react(observation);
  assert.deepEqual(half.exportMemory().portalSites,begun.portalSites);
});
