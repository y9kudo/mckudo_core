import {planRouteAsync,readRouteWorld} from './navigation.js';
import {groundCost} from './ground-preference.js';
import {leaseNavigationRoute} from './route-lease.js';

const axes=['x','y','z'];
const distance=(a,b)=>Math.max(...axes.map(k=>Math.abs(a[k]-b[k])));

/** Compute one optional, non-editing segment while the current segment finishes.
 * Only a finished result with valid read dependencies can cross the handoff.
 * A slow search never holds up movement. Normal planning handles every miss.
 */
export function previewGroundSegment(client,start,args,{signal,occupied=()=>false,maxDrop,fallPolicy,planner=planRouteAsync}={}){
  const controller=new AbortController();
  const combined=signal?AbortSignal.any([controller.signal,signal]):controller.signal;
  const view=readRouteWorld(client.world),stamp=view.getRevision();
  const {dimension,health,food}=client.state;
  const corrections=client.metrics.corrections,policy=client.navigationPolicy;
  const inventory=client.inventory.revision,protection=client.protection?.revision;
  const goal={x:Math.floor(args.x),y:Math.floor(args.y),z:Math.floor(args.z)};
  const extent=distance(start,goal),far=extent>96;
  const segmentGoal=far?Object.fromEntries(axes.map(k=>[k,Math.round(start[k]+(goal[k]-start[k])*96/extent)])):goal;
  const current=()=>!combined.aborted&&client.state.status==='ready'&&client.state.dimension===dimension&&
    client.state.health===health&&client.state.food===food&&client.metrics.corrections===corrections&&
    client.navigationPolicy===policy&&client.inventory.revision===inventory&&client.protection?.revision===protection&&
    stamp!==false&&view.getRevision()===stamp;
  let candidate=null,settled=false,used=false;
  client.metrics.segmentPreviews=(client.metrics.segmentPreviews||0)+1;
  const done=Promise.resolve().then(()=>planner({
    start,goal:segmentGoal,range:far?0:args.range??1,signal:combined,getBlock:view.getBlock,
    edgeCost:groundCost(client,view.getBlock),occupied,maxDistance:96,maxNodes:2000,maxDrop,fallPolicy,
    allowPartial:far,bridgeBudget:0
  },{getRevision:view.getRevision,sliceMs:1,nodesPerSlice:32})).then(route=>{
    if(route.status==='planned'&&route.steps.length&&current()&&distance(route.target,goal)<extent&&
       !route.fallDamage&&route.steps.every(s=>['walk','jump','drop'].includes(s.kind))){
      candidate={...route,partial:far||!!route.partial,strategy:'lookahead',finalGoal:goal,segmentGoal};
    }
  }).catch(()=>{candidate=null;}).finally(()=>{settled=true;});
  const cancel=()=>{controller.abort();candidate=null;};
  return {
    done,cancel,
    take(){
      if(used)return null;
      used=true;
      if(!settled||!candidate||!current()||candidate.steps.some(s=>occupied(s.position))){
        cancel();
        return null;
      }
      const steps=candidate.steps;
      const lease=leaseNavigationRoute(client,candidate,start,args,()=>current()&&!steps.some(s=>occupied(s.position)));
      if(lease)client.metrics.segmentPreviewHits=(client.metrics.segmentPreviewHits||0)+1;
      return lease;
    }
  };
}
