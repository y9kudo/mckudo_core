import {test} from 'node:test';
import assert from 'node:assert/strict';
import {surveyWaypoint,portalCenter,createPortalSurvey} from '../src/portal-survey.js';
import {endPortalDrop,enterPortal} from '../packages/omconnect/src/portals.js';
import {createScenario} from '../src/scenario.js';
import {planRoute} from '../src/navigation.js';
import {catalogFromMinecraftData} from '../src/catalog.js';
import minecraftData from 'minecraft-data';

const air={name:'air',boundingBox:'empty',shapes:[]},rock={name:'stone',boundingBox:'block',diggable:true};
const dimension='minecraft:overworld',center={x:12,y:24,z:-5};
const roof={x:11,y:31,z:-5};
const room=p=>p.y===24&&Math.abs(p.x-12)<=1&&Math.abs(p.z+5)<=1?{name:'end_portal'}:
  p.y>=30&&(p.x!==12||p.z!==-5)&&p.y!==31&&p.y!==32?rock:air;
const current={x:11.5,y:31,z:-4.5};
const client=read=>({world:{blockAt:read,minY:-64,height:384},inventory:{items:()=>[]},registry:{blocksByName:{}},
  state:{dimension,position:current,onGround:true,status:'ready',health:20}});
const observation={dimension,self:{position:current,onGround:true},inventory:{'minecraft:stone_pickaxe':1}};
const results=[{name:'minecraft:end_portal',position:{x:center.x+1,y:center.y,z:center.z-1}}];
for(const name of ['skeleton','zombie','husk','drowned','zombie_villager','spider','cave_spider']){
test('an unarmed recovery bends around a surface '+name+' instead of repeating the same retreat',()=>{
  const read=p=>p.y===24&&Math.abs(p.x-12)<=1&&Math.abs(p.z+5)<=1?{name:'end_portal'}:
    p.y>=31||p.x===12&&p.z===-5&&p.y>24?air:rock;
  const c=client(read),survey=createPortalSurvey({client:c,memory:{index:1,portal:center}});
  const archer={name,id:'48',hostile:true,position:{x:-5.5,y:31,z:-4.5}};
  const o={dimension,inventory:{},entities:[archer],self:{position:{x:-18.5,y:31,z:-4.5},health:14,onGround:true}};
  for(let i=0;i<12&&!survey.ready(o);i++){
    const next=survey.recover(o).action;
    assert.equal(next?.skill,'navigate');
    const start={x:Math.floor(o.self.position.x),y:31,z:Math.floor(o.self.position.z)};
    const goal={x:next.args.x,y:next.args.y,z:next.args.z};
    const path=planRoute({start,goal,getBlock:read,maxDrop:3});
    assert.equal(path.status,'planned');
    assert.ok(path.steps.length);
    for(const {position:q} of path.steps)
      assert.ok(Math.hypot(q.x+.5-archer.position.x,q.z+.5-archer.position.z)>8);
    o.self.position={x:goal.x+.5,y:goal.y,z:goal.z+.5};
  }
  assert.deepEqual(survey.ready(o),center);
});
}
test('a low-health return can cut a protected-checked switchback around an otherwise fatal step',()=>{
  const removed=new Set(),key=p=>[p.x,p.y,p.z].join('/');
  const read=p=>{
    if(p.y===24&&Math.abs(p.x-12)<=1&&Math.abs(p.z+5)<=1)return {name:'end_portal'};
    if(removed.has(key(p)))return air;
    if(p.z===-5&&((p.x===12&&p.y>=25&&p.y<=32)||(p.x===11&&p.y>=31&&p.y<=38)||
      (p.x===10&&p.y>=37&&p.y<=40)||(p.x===9&&p.y>=39&&p.y<=40)))return air;
    return rock;
  };
  const c=client(read),make=()=>createPortalSurvey({client:c,memory:{index:1,portal:center}});
  const o={...observation,inventory:{},self:{...observation.self,position:{x:9,y:39,z:-5},health:9.5}};
  const survey=make(),check=()=>({allowed:true});
  c.protection={structures:false,check};
  const first=survey.recover(o).action;
  assert.equal(first?.skill,'navigate');
  assert.equal(first.args.y,37);
  o.self.position={x:10,y:37,z:-5};
  c.protection.check=()=>({allowed:false});
  assert.equal(make().recover(o).action,null);
  c.protection.check=check;
  let digs=0;
  for(let i=0;i<14&&!survey.ready(o);i++){
    const a=survey.recover(o).action;
    assert.ok(a);
    const p=o.self.position,q={x:a.args.x,y:a.args.y,z:a.args.z};
    if(a.skill==='dig'){
      assert.ok(p.x!==q.x||p.z!==q.z);
      assert.equal(a.args.dropRequired,false);
      assert.equal(read(q).name,'stone');
      removed.add(key(q));digs++;
    }else{
      assert.equal(a.skill,'navigate');
      assert.ok(a.args.maxDrop<=3);
      assert.equal(planRoute({start:p,goal:q,getBlock:read,maxDrop:3}).status,'planned');
      o.self.position=q;
    }
  }
  assert.ok(digs>=3&&digs<=6);
  assert.deepEqual(survey.ready(o),center);
});

test('return across a recut ledge reevaluates health at each damaging landing',()=>{
  const read=p=>{
    if(p.y===24&&Math.abs(p.x-12)<=1&&Math.abs(p.z+5)<=1)return {name:'end_portal'};
    if(p.z!==-5)return rock;
    if(p.x===12&&p.y>=25&&p.y<=32)return air;
    for(const [x,bottom,top] of [[11,31,38],[10,37,44],[9,43,44]])
      if(p.x===x&&p.y>=bottom&&p.y<=top)return air;
    return rock;
  };
  const c=client(read),survey=createPortalSurvey({client:c,memory:{index:1,portal:center}});
  const o={...observation,self:{...observation.self,position:{x:9,y:43,z:-5},health:20}};
  const first=survey.recover(o).action;
  assert.equal(first?.skill,'navigate');
  assert.equal(first.args.y,37);
  assert.equal(first.args.maxDrop,6);
  const sideCave={name:'creeper',kind:'mob',hostile:true,position:{x:-5.5,y:45,z:-4.5}};
  assert.deepEqual(survey.recover({...o,entities:[sideCave]}).action,first);
  const guarded={...sideCave,position:{x:12.5,y:38,z:-4.5}};
  assert.equal(survey.recover({...o,entities:[guarded]}).action,null);
  o.self.position=first.args;
  o.self.health=10;
  assert.equal(survey.recover(o).action,null);
  assert.equal(survey.recover({...o,entities:[{...sideCave,position:{...sideCave.position,y:39}}]}).action,null);
  o.self.health=16;
  assert.equal(survey.recover(o).action.args.y,31);
});
test('a respawn during the fight can retrace a deep open staircase and re-enter only a confirmed gateway',()=>{
  const key=p=>[p.x,p.y,p.z].join('/');
  const path=[roof,...Array.from({length:68},(_,i)=>({x:10-i,y:32+i,z:-5}))];
  const open=new Set(path.flatMap(p=>[0,1,2].map(d=>key({...p,y:p.y+d}))));
  let active=true;
  const read=p=>{
    if(p.y===center.y&&Math.abs(p.x-center.x)<=1&&Math.abs(p.z-center.z)<=1)return active?{name:'end_portal'}:air;
    if(p.x===center.x&&p.z===center.z&&p.y>=25&&p.y<=32)return air;
    return open.has(key(p))?air:rock;
  };
  const c=client(read),survey=createPortalSurvey({client:c,memory:{index:1,portal:center},
    resourceFactory:()=>{throw Error('A return to an open staircase does not require mining gear.');}});
  const scenario={schemaVersion:1,name:'Rejoin',steps:[{id:'go',type:'travel',dimension:'minecraft:the_end'},{id:'finish',type:'dragon'}]};
  const ctl=createScenario({scenario,catalog:catalogFromMinecraftData(minecraftData('1.21.1')),getBlock:read,portalSurvey:survey,
    dragonCombat:{react:()=>({action:null,reason:'Waiting for target.'})}});
  const o={...observation,inventory:{},self:{...observation.self,health:20,food:20,position:current}};
  ctl.reactor.react({...o,dimension:'minecraft:the_end'});
  o.self.position=path.at(-1);
  let moves=0;
  while(moves++<16){
    const next=ctl.reactor.react(o).action;
    if(next?.skill==='enterPortal')break;
    assert.equal(next?.skill,'navigate');
    assert.equal(next.args.bridge,false);assert.equal(next.args.excavate,false);
    assert.ok(next.args.y<o.self.position.y&&next.args.y>=o.self.position.y-32);
    o.self.position=path.find(p=>key(p)===key(next.args));
    assert.ok(o.self.position);
  }
  assert.deepEqual(o.self.position,roof);
  assert.equal(ctl.reactor.react(o).action.skill,'enterPortal');
  assert.deepEqual(ctl.snapshot().completed,['go']);
  active=false;
  assert.equal(ctl.reactor.react(o).action,null);
  const unapproved=createScenario({scenario:{...scenario,steps:scenario.steps.slice(1)},catalog:catalogFromMinecraftData(minecraftData('1.21.1')),portalSurvey:survey});
  active=true;
  assert.equal(unapproved.reactor.react(o).action,null);
});
test('survey is relative to the spawn bearing and makes adjacent sweeps in opposite directions',()=>{
  assert.deepEqual(surveyWaypoint({x:0,y:72,z:-500},0),{x:0,y:72,z:-1280});
  const home={x:-82,y:69,z:15};
  const radius=n=>{const p=surveyWaypoint(home,n);return Math.hypot(p.x,p.z);};
  for(let i=0;i<22;i++){
    const a=surveyWaypoint(home,i),b=surveyWaypoint(home,i+1);
    assert.ok(Math.hypot(a.x-b.x,a.z-b.z)<162);
    assert.ok(Math.abs(radius(i)-(i>=6&&i<=16?1440:1280))<1);
  }
  assert.ok(radius(22)<radius(31)&&radius(32)>radius(41));
  assert.ok(Math.abs(radius(31)-radius(32))<2);
  assert.deepEqual(surveyWaypoint(home,22),surveyWaypoint(home,0));
});
for(const portal of [null,{x:0,y:24,z:166}])test('opening a skylight on a three-block bank avoids a trench '+(portal?'on the long approach to a known portal':'during exploration'),()=>{
  const holes=new Set(['0/68/0','0/69/0']);
  const key=p=>[p.x,p.y,p.z].join('/');
  const read=p=>portal&&p.y===portal.y&&Math.abs(p.z-portal.z)<=1&&Math.abs(p.x)<=1?{name:'end_portal'}:
    p.y>=71||holes.has(key(p))?air:p.y===70?{...rock,name:'grass_block'}:{...rock,name:'dirt'};
  const c=client(read),home={x:0,y:75,z:1};
  c.state.position={x:.5,y:68,z:.5};
  const o={...observation,self:{position:c.state.position,onGround:true,health:20}};
  const survey=createPortalSurvey({client:c,memory:{index:22,portal}});
  let edits=0;
  for(let i=0;i<14&&o.self.position.y<71;i++){
    const action=survey.react(o,home).action;
    assert.ok(action);
    const p=action.args;
    if(action.skill==='dig'){
      assert.notEqual(read(p).name,'air');
      holes.add(key(p));edits++;
    }else{
      assert.equal(action.skill,'navigate');
      assert.equal(read(p).name,'air');
      assert.equal(read({...p,y:p.y+1}).name,'air');
      assert.notEqual(read({...p,y:p.y-1}).name,'air');
      c.state.position=o.self.position={x:p.x+.5,y:p.y,z:p.z+.5};
    }
  }
  assert.equal(o.self.position.y,71);
  assert.ok(edits<=6);
});

test('an approach from a low cave still takes the open stairs when the portal is far away',()=>{
  const portal={x:0,y:22,z:196};
  const read=p=>{
    if(p.y===portal.y&&Math.abs(p.z-portal.z)<=1&&Math.abs(p.x)<=1)return {name:'end_portal'};
    if(p.y>=70)return air;
    if(!p.x&&p.z>=0&&p.z<=12&&p.y>=58-p.z&&p.y<=60-p.z)return air;
    if(!p.z&&p.x>=0&&p.x<=12&&p.y>=58+p.x&&p.y<=60+p.x)return air;
    return rock;
  };
  const c=client(read),start={x:.5,y:58,z:.5};
  c.state.position=start;
  const o={...observation,self:{position:start,onGround:true,health:20}};
  const survey=createPortalSurvey({client:c,memory:{index:22,portal}});
  const {action}=survey.react(o,start);
  assert.equal(action.skill,'navigate');
  assert.ok(action.args.y>=69);
});

test('a single portal block or unloaded part of the 3x3 area is not proof of an entrance',()=>{
  assert.deepEqual(portalCenter(results,room),center);
  const partial=p=>p.x===center.x&&p.z===center.z?null:room(p);
  assert.equal(portalCenter(results,partial),null);
  assert.equal(endPortalDrop(current,center,partial),false);
  assert.equal(endPortalDrop(current,center,room),true);
  assert.equal(endPortalDrop(current,center,p=>p.x===12&&p.y===27?rock:room(p)),false);
  assert.equal(endPortalDrop({...current,x:9.5},center,room),false);
  assert.equal(endPortalDrop(current,center,p=>p.x===11&&p.y===30?air:room(p)),false);
});
test('survey follows a radial strip through the full ring before turning away from spawn bearing',()=>{
  const home={x:-180,y:64,z:0}, read=p=>p.y<64?rock:air;
  const c=client(read), o={...observation,self:{onGround:true}};
  c.world.findBlocks=async()=>({blocks:[]});
  const survey=createPortalSurvey({client:c});
  for(const radius of [1280,1440,1600,1760,1920,2080,2240,2400,2560]){
    c.state.position=o.self.position={x:-radius+.5,y:64,z:.5};
    const {action}=survey.react(o,home);
    assert.equal(action?.skill,'navigate');
    assert.ok(action.args.x < -radius,'do not turn along the inner arc while the strip is incomplete');
    assert.ok(Math.abs(action.args.z)<=1);
  }
  const restored=createPortalSurvey({client:c,memory:survey.exportMemory()});
  c.state.position=o.self.position={x:-2719.5,y:64,z:.5};
  const next=restored.react(o,home).action;
  assert.ok(next.args.z<0,'switch to the adjacent return strip');
});
test('a re-equipped surveyor replaces a lost shield from carried materials before returning to patrol territory',()=>{
  const c=client(p=>p.y<65?rock:air),p={x:20.5,y:65,z:-4.5};
  c.state.position=p;
  const inv={'minecraft:iron_pickaxe':1,'minecraft:iron_sword':1,'minecraft:raw_iron':1,'minecraft:coal':2,
    'minecraft:birch_log':2,'minecraft:oak_planks':1,'minecraft:acacia_planks':2,'minecraft:cobblestone':154};
  const o={dimension,self:{position:p,onGround:true,health:20,food:19,freeInventorySlots:4},
    inventory:inv,entities:[],equipment:{chest:{name:'iron_chestplate'}}};
  let now=1000;
  const init=()=>createPortalSurvey({client:c,clock:()=>now,memory:{index:1,portal:null},resourceFactory:goal=>
    ({react:()=>({action:{skill:'craft',args:{item:Object.keys(goal)[0]}}})})});
  const survey=init();
  const craft=(obs,planner=init())=>planner.react(obs,p).action?.args?.item;
  assert.equal(craft(o,survey),'minecraft:shield');
  const without=(...keys)=>({...o,inventory:Object.fromEntries(Object.entries(inv).filter(([k])=>!keys.includes(k.slice(10))))});
  for(const change of [without('coal'),without('cobblestone'),without('raw_iron'),without('birch_log'),
    {...o,self:{...o.self,shield:true}},{...o,self:{...o.self,health:5}},{...o,self:{...o.self,freeInventorySlots:1}},
    {...o,entities:[{name:'pillager',hostile:true,position:{...p,x:32}}]}])
    assert.notEqual(craft(change),'minecraft:shield');
  const ingot=without('coal','cobblestone','raw_iron');
  ingot.inventory['minecraft:iron_ingot']=1;
  assert.equal(craft(ingot),'minecraft:shield');
  // Consumed inputs are absent during smelting. The plan gets a bounded opportunity to finish.
  now+=12000;
  assert.equal(craft(without('raw_iron'),survey),'minecraft:shield');
  now+=65000;
  assert.notEqual(craft(o,survey),'minecraft:shield');
  now+=130000;
  assert.equal(craft(o,survey),'minecraft:shield');
  o.inventory['minecraft:shield']=1;
  assert.notEqual(craft(o,survey),'minecraft:shield');
});
test('an unarmed surveyor finishes the basic stone kit after losing the loadout far from a portal',()=>{
  const c=client(p=>p.y<65?rock:air),p={x:20.5,y:65,z:-4.5};
  c.state.position=p;
  const plans=[];
  const survey=createPortalSurvey({client:c,memory:{index:1,portal:null},resourceFactory:goal=>{
    plans.push(goal);
    return {react:()=>({action:{skill:'craft',args:{item:Object.keys(goal)[0]}}})};
  }});
  const o={dimension,self:{position:p,onGround:true,health:20},inventory:{},equipment:{head:null,chest:null,legs:null,feet:null}};
  assert.equal(survey.react(o,p).action.args.item,'minecraft:stone_pickaxe');
  o.inventory['minecraft:wooden_pickaxe']=1;
  assert.equal(survey.react(o,p).action.args.item,'minecraft:stone_pickaxe');
  o.inventory['minecraft:stone_pickaxe']=1;
  assert.equal(survey.react(o,p).action.args.item,'minecraft:stone_sword');
  o.inventory['minecraft:stone_sword']=1;
  assert.notEqual(survey.react(o,p).action?.skill,'craft');
  assert.deepEqual(plans,[{'minecraft:stone_pickaxe':1},{'minecraft:stone_sword':1}]);
  delete o.inventory['minecraft:stone_sword'];
  o.inventory['minecraft:iron_axe']=1;
  assert.notEqual(survey.react(o,p).action?.skill,'craft');
});
test('the final approach replaces spent picks even when an iron pick remains in the inventory',()=>{
  const terrain=p=>p.y===24?room(p):p.y<65?rock:air;
  const c=client(terrain),p={x:26.5,y:65,z:-4.5};
  c.state.position=p;
  c.registry.items={1:{name:'iron_pickaxe',maxDurability:250},2:{name:'stone_pickaxe',maxDurability:131}};
  const make=(name,type,damage)=>({name,type,count:1,raw:{components:[{type:'damage',data:damage}]}});
  const picks=[make('iron_pickaxe',1,249),make('stone_pickaxe',2,130)];
  c.inventory.items=()=>picks;
  const o={dimension,self:{position:p,onGround:true,health:20},inventory:{'minecraft:iron_pickaxe':1,
    'minecraft:stone_pickaxe':1,'minecraft:stick':2,'minecraft:cobblestone':10}};
  const plans=[];
  const survey=createPortalSurvey({client:c,memory:{index:0,portal:center},resourceFactory:target=>{
    plans.push(target);
    return {react:()=>({action:{skill:'craft',args:{item:'minecraft:stone_pickaxe'}}})};
  }});
  assert.equal(survey.react(o,p).action.skill,'craft');
  assert.deepEqual(plans,[{'minecraft:stone_pickaxe':1}]);
  picks[1]=make('stone_pickaxe',2,119);
  assert.equal(survey.react(o,p).action.skill,'craft');
  assert.deepEqual(plans.at(-1),{'minecraft:stone_pickaxe':2});
  picks.push(make('stone_pickaxe',2,0));
  o.inventory['minecraft:stone_pickaxe']++;
  assert.notEqual(survey.react(o,p).action.skill,'craft');
});

test('a formerly active portal is checked again before entry, even when resuming',()=>{
  const c=client(room);
  const survey=createPortalSurvey({client:c,memory:{index:3,portal:center}});
  assert.deepEqual(survey.ready(observation),center);
  assert.equal(survey.react(observation,roof),null);
  c.world.blockAt=p=>p.y===24?air:room(p);
  assert.equal(survey.ready(observation),null);
  assert.throws(()=>createPortalSurvey({client:c,memory:{index:-1,portal:center}}),/checkpoint/);
});
test('open a verified roof column from beside it, never from the supporting tile',()=>{
  const read=p=>p.y===30?rock:room(p),c=client(read);
  const survey=createPortalSurvey({client:c,memory:{index:7,portal:center}});
  assert.deepEqual(survey.react(observation,roof).action,
    {skill:'dig',args:{x:12,y:30,z:-5,block:'minecraft:stone',dropRequired:false}});
  c.protection={check:()=>({allowed:false})};
  assert.equal(survey.react(observation,roof).action,null);
});
test('a buried roof can be opened under a stable ceiling but not under gravel or water',()=>{
  let ceiling=rock;
  const read=p=>p.x===12&&p.z===-5&&p.y>29?p.y===33?ceiling:rock:room(p);
  const survey=createPortalSurvey({client:client(read),memory:{index:0,portal:center}});
  assert.deepEqual(survey.react(observation,roof).action.args,{x:12,y:32,z:-5,block:'minecraft:stone',dropRequired:false});
  ceiling={...rock,name:'gravel'};
  assert.equal(survey.react(observation,roof).action,null);
  ceiling={name:'water',boundingBox:'empty'};
  assert.equal(survey.react(observation,roof).action,null);
});
test('follow an observed staircase around a flooded layer and stop beside a verified drop',()=>{
  let t=1;
  const edits=new Set(),key=p=>[p.x,p.y,p.z].join('/');
  const read=p=>{
    if(edits.has(key(p)))return air;
    if(p.y===24)return room(p);
    if(p.y>24&&p.y<30&&Math.max(Math.abs(p.x-center.x),Math.abs(p.z-center.z))<=4)return air;
    if(p.y===39&&Math.abs(p.x-center.x)<5&&Math.abs(p.z-center.z)<5)return {name:'water',boundingBox:'empty'};
    return p.y<47?rock:air;
  };
  const c=client(read),start={x:13.5,y:47,z:-4.5},o={...observation,self:{position:start,onGround:true,health:20}};
  const survey=createPortalSurvey({client:c,clock:()=>t,memory:{index:1,portal:center}});
  for(let i=0;i<200&&!survey.ready(o);i++){
    const decision=survey.react(o,start),a=decision.action;
    assert.ok(a,decision.reason);
    const q=a.args;
    if(a.skill==='navigate'){
      assert.equal(read({...q,y:q.y-1}),rock);
      c.state.position=o.self.position={x:q.x+.5,y:q.y,z:q.z+.5};
    }else{
      assert.equal(a.skill,'dig');
      assert.notEqual(read(q).name,'water');
      assert.notEqual(read({...q,y:q.y+1}).name,'water');
      edits.add(key(q));
    }
    t+=1200;survey.recordResult({outcome:'success'},a);
  }
  assert.deepEqual(survey.ready(o),center);
});
test('start a dry stair from shore to a portal beneath a wide ocean rather than extending a bridge indefinitely',()=>{
  const portal={x:0,y:-5,z:0},sea={name:'water',boundingBox:'empty',shapes:[]};
  const support={...rock,name:'cobblestone'};
  const key=p=>[p.x,p.y,p.z].join('/');
  const changes=new Map();
  const read=p=>{
    if(changes.has(key(p)))return changes.get(key(p));
    if(p.y>63)return air;
    if(p.y===63&&p.x>=-46&&p.x<=-17&&p.z===0)return support;
    if(p.y>40&&p.x>=-46)return p.y===63?air:sea;
    if(p.y===-5&&Math.abs(p.x)<=1&&Math.abs(p.z)<=1)return {name:'end_portal'};
    if(p.y<1&&p.y>-5&&Math.abs(p.x)<=4&&Math.abs(p.z)<=4)return air;
    return rock;
  };
  let t=50,placed=0;
  const c=client(read),start={x:-16.5,y:64,z:.5},o={...observation,self:{position:start,onGround:true,health:20}};
  c.state.position=start;
  c.registry.blocksByName.cobblestone=support;
  c.inventory.items=()=>[{name:'cobblestone',count:128-placed}];
  const survey=createPortalSurvey({client:c,clock:()=>t,memory:{index:1,portal}});
  for(let i=0;i<440&&!survey.ready(o);i++){
    const decision=survey.react(o,start),a=decision.action;
    assert.ok(a,decision.reason);
    const q=a.args;
    if(a.skill==='navigate'){
      assert.equal(read(q),air);
      assert.equal(read({...q,y:q.y+1}),air);
      assert.equal(read({...q,y:q.y-1}).boundingBox,'block');
      c.state.position=o.self.position={x:q.x+.5,y:q.y,z:q.z+.5};
    }else if(a.skill==='place'){
      assert.equal(read(q),air);
      assert.ok(++placed<=4,'do not extend the bridge on top of the water');
      changes.set(key(q),support);
    }else{
      assert.equal(a.skill,'dig');
      assert.equal(read(q),rock);
      for(const [x,y,z] of [[0,1,0],[0,0,-1],[0,0,1],[1,0,0],[-1,0,0]]){
        assert.notEqual(read({x:q.x+x,y:q.y+y,z:q.z+z}),sea);
      }
      changes.set(key(q),air);
    }
    t+=1200;survey.recordResult({outcome:'success'},a);
  }
  assert.deepEqual(survey.ready(o),portal);
});

test('the normal movement loop must confirm the dimension change after crossing the roof edge',async()=>{
  const c=client(room);
  let control,moved=false;
  c.stopMovement=()=>{control=null;};
  c.lookAt=()=>{};
  Object.defineProperty(c,'control',{set(value){control=value;moved=control.x>0&&!control.jump;c.state.dimension='minecraft:the_end';}});
  const response=await enterPortal(c,{...center,dimension:'minecraft:the_end'},AbortSignal.timeout(1000),
    {run:()=>assert.fail('no path across an unsupported square')});
  assert.equal(response.serverConfirmed,true);
  assert.equal(moved,true);
  assert.equal(control,null);
  assert.equal(c.dimensionRequested,null);
});
test('a long scan indexes only live Overworld observations, then steers toward its finding',async()=>{
  const c=client(p=>p.y===24?room(p):p.y<64?rock:air);
  const o={...observation,self:{position:{x:87.5,y:64,z:-4.5},onGround:true}};
  let calls=0;
  c.world.findBlocks=async criteria=>{assert.deepEqual(criteria.names,['end_portal']);calls++;return {blocks:results};};
  const survey=createPortalSurvey({client:c});
  const action=survey.react(o,{x:87,y:64,z:-4}).action;
  assert.equal(action.skill,'navigate');
  assert.ok(action.args.x>87);
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(survey.exportMemory().portal,center);
  assert.equal(calls,1);
  assert.equal(survey.ready(o),null);
  assert.equal(survey.react({...o,dimension:'minecraft:the_nether'},roof).action,null);
});
