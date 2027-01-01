import {isAir,isFullBlock,planRouteToAnyAsync,readRouteWorld} from './navigation.js';
import {leaseNavigationRoute} from './route-lease.js';

const margin=(p,e)=>Math.hypot(p.x-e.position.x,p.z-e.position.z)-
  Math.min(12,Math.max(1,e.metadata?.radius||3));

/** Supports both the public observation and a live entity. */
export function breathCoversCell(p,e){
  return e.name==='area_effect_cloud'&&e.position&&Math.abs(p.y-e.position.y)<4&&
    Math.hypot(p.x+.5-e.position.x,p.z+.5-e.position.z)<(e.radius||e.metadata?.radius||3)+2;
}

/** Reject a straightened segment that cuts across a planned detour. */
export function crossesBreath(p,d,length,entities,start){
  const norm=Math.hypot(d.x,d.z);
  if(!norm||!length)return false;
  const x=d.x/norm,z=d.z/norm;
  for(const e of entities){
    if(e.name!=='area_effect_cloud'||!e.position||breathCoversCell(start,e))continue;
    const t=Math.min(length,Math.max(0,(e.position.x-p.x)*x+(e.position.z-p.z)*z));
    if(breathCoversCell({x:p.x+x*t-.5,y:p.y,z:p.z+z*t-.5},e))return true;
  }
  return false;
}

/** Leave a breath cloud by the nearest confirmed exit. Never backpedal
 * blindly, even if the apparent escape direction points over the void.
 */
export async function cloudEscape(client,signal){
  const {position,dimension,onGround}=client.state;
  if(!onGround||dimension!=='minecraft:the_end')return null;
  const entities=[...client.entities.values()].filter(e=>e.position);
  const clouds=entities.filter(e=>e.name==='area_effect_cloud'&&
    Math.abs(e.position.y-position.y)<3&&margin(position,e)<8);
  if(!clouds.length)return null;
  const safeDistance=p=>Math.min(...clouds.map(e=>margin(p,e)));
  const initial=safeDistance(position);
  if(initial>=2)return null;
  const start={x:Math.floor(position.x),y:Math.floor(position.y),z:Math.floor(position.z)};
  const view=readRouteWorld(client.world),revision=view.getRevision(),read=view.getBlock;
  const center=p=>({x:p.x+.5,y:p.y,z:p.z+.5});
  const blocked=entities.filter(e=>e.name==='end_crystal'||e.kind==='player'&&e.gameMode!==3&&String(e.id)!==String(client.state.entityId));
  const occupied=p=>blocked.some(e=>Math.hypot(p.x+.5-e.position.x,p.y-e.position.y,p.z+.5-e.position.z)<(e.name==='end_crystal'?12:1));
  const goals=[],fallback=[];
  for(let dx=-9;dx<=9;dx++)for(let dz=-9;dz<=9;dz++){
    const x=start.x+dx,z=start.z+dz,d=Math.hypot(dx,dz);
    if(d<1||d>10)continue;
    const space=safeDistance({x:x+.5,z:z+.5});
    if(space<initial+.6)continue;
    for(const dy of [0,1,-1,-2,2,3,-3]){
      const p={x,y:start.y+dy,z};
      if(!isAir(read(p))||!isAir(read({...p,y:p.y+1}))||!isFullBlock(read({...p,y:p.y-1}))||occupied(p))continue;
      (space>=2?goals:fallback).push({p,cost:d+.4*Math.abs(dy)-.25*space,space});
      break;
    }
  }
  goals.sort((a,b)=>a.cost-b.cost);
  fallback.sort((a,b)=>b.space-a.space);
  for(const group of [goals,fallback]){
    if(!group.length)continue;
    const route=await planRouteToAnyAsync({start,goals:group.slice(0,96).map(t=>t.p),getBlock:read,occupied,
      maxNodes:1250,maxDistance:12,maxDrop:2,signal,
      edgeCost:(from,to)=>Math.min(12,Math.max(0,safeDistance(center(from))-safeDistance(center(to)))*4)
    },{getRevision:view.getRevision});
    if(route.status!=='planned'||!route.steps.length)continue;
    const args={...route.selectedGoal,range:0,bridge:false,sprintJump:false,maxDrop:2};
    const lease=leaseNavigationRoute(client,route,start,args,()=>view.getRevision()===revision);
    if(lease)args.routeLease=lease;
    return args;
  }
  return null;
}
