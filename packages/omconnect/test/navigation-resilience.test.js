import test from 'node:test';
import assert from 'node:assert/strict';
import {OMConnect, planRoute, createNavigationSession} from '../index.js';
import {executeNavigate} from '../src/movement.js';
import {stepPhysics} from '../src/physics.js';

const air={name:'air',boundingBox:'empty',shapes:[]};
const stone={name:'stone',boundingBox:'block',shapes:[[0,0,0,1,1,1]]};
const flat=p=>p.y<1?stone:air;
const scope={server:'local',worldId:'test',dimension:'overworld',minecraftVersion:'1.21.1'};
const at=(x,y=1,z=0)=>({x,y,z});
const request={start:at(0),goal:at(12)};
const session=options=>createNavigationSession({scope,getBlock:flat,getRevision:()=>0,...options});

test('a different reader at the same revision cannot reuse or poison the default path',async()=>{
  const s=session();
  await s.plan(request);
  const closed=await s.plan({...request,getBlock:p=>p.x>=3?null:flat(p),maxDistance:96});
  assert.equal(closed.status,'blocked');
  assert.equal((await s.plan(request)).cacheHit,true);
});

test('a larger node budget supersedes a partial result and invalid budgets are rejected',async()=>{
  const s=session(),opts={...request,allowPartial:true};
  const partial=await s.plan({...opts,maxNodes:4});
  assert.equal(partial.partial,true);
  const full=await s.plan(opts);
  assert.equal(full.partial,false);
  assert.deepEqual(full.target,request.goal);
  await assert.rejects(s.plan({...opts,maxNodes:0}),/maxNodes/);
});

test('a stale view returned by a custom asynchronous backend is never published',async()=>{
  let revision=0;
  const s=session({getRevision:()=>revision,planner:async opts=>{
    const route=planRoute(opts);revision++;return route;
  }});
  await assert.rejects(s.plan(request),e=>e.code==='STALE_WORLD');
  assert.equal(s.snapshot().routes,0);
  assert.equal(s.snapshot().segments,0);
});

test('boolean section views are revalidated even if both report current',async()=>{
  let blocked=false;
  const s=session({getBlock:p=>blocked&&p.x===4&&p.z===0?null:flat(p)});
  const view={getRevision:()=>true};
  await s.plan(request,view);blocked=true;
  const route=await s.plan(request,view);
  assert.equal(route.cacheHit,false);
  assert.ok(route.steps.every(({position:p})=>p.x!==4||p.z!==0));
  assert.equal(s.snapshot().invalidations,1);
});

test('intermediate segments make progress even when arrival tolerance spans the local radius',async()=>{
  const s=session({segmentDistance:8});
  const first=await s.plan({...request,goal:at(20),range:8});
  assert.deepEqual(first.target,at(8));assert.equal(first.partial,true);
  const arrived=await s.plan({start:at(15),goal:at(20),range:8});
  assert.equal(arrived.partial,false);assert.equal(arrived.steps.length,0);
});

test('clear and close discard regional hints as well as local paths',async()=>{
  const s=session(),opts={...request,goal:at(40)};
  for(const operation of ['clear','close']){
    await s.plan(opts);assert.ok(s.snapshot().connections>0);
    s[operation]();
    assert.equal(s.snapshot().regions,0);assert.equal(s.snapshot().routes,0);
    assert.deepEqual(s.exportMemory().graph.edges,[]);
  }
});

test('solid floors prune impossible deep drops without hiding actual shafts',()=>{
  let lowest=0;
  assert.equal(planRoute({...request,maxDrop:16,getBlock:p=>{lowest=Math.min(lowest,p.y);return flat(p);}}).status,'planned');
  assert.ok(lowest>=-1);
  const descent=planRoute({start:at(0,6),goal:at(1),maxDrop:16,getBlock:p=>p.x<=0&&p.y<6?stone:flat(p)});
  assert.equal(descent.status,'planned');assert.equal(descent.steps[0].kind,'drop');
  assert.equal(descent.fallDamage,2);
});

// The world changes after the planner has finished. The executor must observe it
// without asking the planner to anticipate an unobserved obstacle.
function clientWithObstacle({repeat=false}={}){
  const c=new OMConnect();
  Object.assign(c.state,{position:at(.5,1,.5),yaw:-90,pitch:0,onGround:true,health:20,food:20,velocity:at(0,0),status:'ready'});
  c.client={state:'play',write(){},end(){}};
  let wall=false,searches=0;
  c.world.blockAt=p=>wall&&Math.floor(p.x)===3&&Math.floor(p.z)===0?stone:flat(p);
  c.vectorize.planGroundSegmentAsync=async options=>{
    searches++;
    if(repeat)wall=false;
    return planRoute(options);
  };
  // Change terrain after the first steering decision on each straight run.
  const look=c.lookAt.bind(c);
  c.lookAt=(...args)=>{if(repeat||searches===1)wall=true;return look(...args);};
  return c;
}

const target={...at(6),range:0,bridge:false,sprintJump:false};
test('one request detours around a new wall without learning a false failure',async()=>{
  const c=clientWithObstacle(),events=[],steps=[];
  c.on('navigationReplan',e=>events.push(e));c.on('navigationStep',e=>steps.push(e));
  let detour=0;
  const timer=setInterval(()=>{
    c.state=stepPhysics(c.state,c.control,c.world.blockAt);c.tickLook();c.emit('physics');
    detour=Math.max(detour,Math.abs(c.state.position.z-.5));
  },50);
  try{
    const result=await executeNavigate(c,target,AbortSignal.timeout(8000));
    assert.equal(result.ok,true);assert.ok(detour>.75);
    assert.deepEqual(events.map(e=>e.code),['SUPPORT_CHANGED']);
    assert.equal(c.metrics.navigationReplans,1);
    assert.ok(steps.length&&steps.every(e=>e.outcome==='success'));
    assert.ok(Math.abs(c.state.position.x-6.5)<.3);
  }finally{clearInterval(timer);await c.close();}
});

test('a diagonal side cell losing support stops steering before entering the corner',async()=>{
  const c=clientWithObstacle(),abort=new AbortController();
  let lost=false,reason;
  c.world.blockAt=p=>lost&&p.x===1&&p.z===0?null:flat(p);
  c.lookAt=()=>{lost=true;};
  c.on('navigationReplan',e=>{reason=e.code;abort.abort();});
  try{
    await assert.rejects(executeNavigate(c,{...target,z:6},AbortSignal.any([abort.signal,AbortSignal.timeout(3000)])),e=>e.name==='AbortError');
    assert.equal(reason,'SUPPORT_CHANGED');assert.equal(c.control.x,0);
  }finally{await c.close();}
});

test('a repeatedly obstructed route stops at four retries and releases controls',async()=>{
  const c=clientWithObstacle({repeat:true}),attempts=[];
  c.on('navigationReplan',e=>attempts.push(e.attempt));
  try{
    await assert.rejects(executeNavigate(c,target,AbortSignal.timeout(5000)),e=>e.code==='SUPPORT_CHANGED');
    assert.deepEqual(attempts,[1,2,3,4]);assert.equal(c.control.x,0);
  }finally{await c.close();}
});

test('an abort or correction during the retry delay prevents a new search',async()=>{
  for(const cancel of [true,false]){
    const c=clientWithObstacle(),abort=new AbortController();let count=0;
    c.on('navigationReplan',()=>{count++;if(cancel)abort.abort();else c.metrics.corrections++;});
    try{
      await assert.rejects(executeNavigate(c,target,abort.signal),e=>cancel?e.name==='AbortError':e.code==='SERVER_CORRECTION');
      assert.equal(count,1);
    }finally{await c.close();}
  }
});
