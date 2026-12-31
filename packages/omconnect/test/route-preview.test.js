import test from 'node:test';
import assert from 'node:assert/strict';
import {planRoute,planRouteAsync} from '../src/navigation.js';
import {previewGroundSegment} from '../src/route-preview.js';
import {consumeNavigationRoute} from '../src/route-lease.js';

const solid={name:'stone',boundingBox:'block',shapes:[[0,0,0,1,1,1]],hardness:1.5};
const air={name:'air',boundingBox:'empty',shapes:[]};
const flat=p=>p.y<1?solid:air;
const start={x:0,y:1,z:0},args={x:12,y:1,z:1,range:0};
const client=()=>({
  state:{status:'ready',dimension:'minecraft:overworld',health:20,food:20},
  world:{blockAt:flat,revision:0},metrics:{corrections:0},inventory:{revision:0},protection:{revision:0}
});

test('equal-cost ties follow the goal within a tight budget and retain the octile optimum',async()=>{
  const task={start,goal:{x:88,y:1,z:41},getBlock:flat,maxNodes:100};
  const path=planRoute(task);
  assert.equal(path.status,'planned');
  assert.equal(path.visited,89);
  assert.ok(Math.abs(path.cost-(47+41*Math.SQRT2))<1e-6);
  assert.deepEqual(await planRouteAsync(task,{nodesPerSlice:2}),path);
});

test('adaptive expansion can retain a complete tunnel without sacrificing protected blocks',()=>{
  const task={start,goal:{x:8,y:1,z:0},adaptive:true,
    getBlock:p=>p.x>=1&&p.x<=6?solid:flat(p),canDig:()=>true,maxNodes:160};
  const route=planRoute(task);
  assert.equal(route.status,'planned');
  assert.equal(route.budgetFallback,true);
  assert.equal(route.steps.filter(s=>s.kind==='dig').length,12);
  assert.equal(route.steps.filter(s=>s.kind==='walk').length,8);
  assert.equal(route.cost,86);
  assert.ok(route.visited<=task.maxNodes);
  assert.equal(planRoute({...task,canDig:(_block,p)=>p.x!==3}).status,'blocked');
  assert.equal(planRoute({...task,getBlock:p=>p.x===3?null:task.getBlock(p)}).status,'blocked');
  assert.throws(()=>planRoute({...task,adaptive:1}),/adaptive/);
});

test('a speculative segment can only be consumed once, from the predicted starting cell',async()=>{
  const c=client(),preview=previewGroundSegment(c,start,args);
  await preview.done;
  const routeLease=preview.take();
  assert.ok(routeLease);
  assert.equal(preview.take(),null);
  const plan=consumeNavigationRoute(c,start,{...args,routeLease});
  assert.equal(plan.strategy,'lookahead');
  assert.deepEqual(plan.target,{x:12,y:1,z:1});
  assert.equal(consumeNavigationRoute(c,start,{...args,routeLease}),null);
  assert.equal(c.metrics.segmentPreviewHits,1);
  const another=previewGroundSegment(c,start,args);
  await another.done;
  assert.equal(consumeNavigationRoute(c,{...start,y:2},{...args,routeLease:another.take()}),null);
});

test('lookahead invalidates changes to the read view, player, movement policy and occupancy',async()=>{
  for(const change of [
    c=>c.world.revision++,c=>c.inventory.revision++,c=>c.protection.revision++,
    c=>c.state.health--,c=>c.state.food--,c=>c.metrics.corrections++,
    c=>c.state.dimension='minecraft:the_end',c=>c.navigationPolicy={},c=>c.state.status='dead'
  ]){
    const c=client(),preview=previewGroundSegment(c,start,args);
    await preview.done;
    change(c);
    assert.equal(preview.take(),null);
  }
  let occupied=false;
  const c=client(),preview=previewGroundSegment(c,start,args,{occupied:p=>p.x===3&&occupied});
  await preview.done;
  const routeLease=preview.take();
  assert.ok(routeLease);
  occupied=true;
  assert.equal(consumeNavigationRoute(c,start,{...args,routeLease}),null);
});

test('an unfinished, aborted or failed search never holds up the next segment',async()=>{
  const c=client();
  let resume;
  const preview=previewGroundSegment(c,start,args,{planner:({signal})=>new Promise(resolve=>{
    resume=()=>{assert.equal(signal.aborted,true);resolve({status:'blocked'});};
  })});
  await Promise.resolve();
  assert.equal(preview.take(),null);
  resume();
  await preview.done;
  const ctrl=new AbortController();
  const aborted=previewGroundSegment(c,start,args,{signal:ctrl.signal});
  ctrl.abort();
  await aborted.done;
  assert.equal(aborted.take(),null);
  const failed=previewGroundSegment(c,start,args,{planner:()=>{throw new Error('search unavailable');}});
  await failed.done;
  assert.equal(failed.take(),null);
  assert.equal(c.metrics.segmentPreviews,3);
});
