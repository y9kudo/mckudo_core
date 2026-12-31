import {test} from 'node:test';
import assert from 'node:assert/strict';
import {surveyWaypoint,portalCenter,createPortalSurvey} from '../src/portal-survey.js';
import {endPortalDrop,enterPortal} from '../packages/omconnect/src/portals.js';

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
