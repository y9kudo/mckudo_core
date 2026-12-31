import {isAir,isFullBlock,planRouteToAny} from './navigation.js';

const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
const floor=p=>({x:Math.floor(p.x),y:Math.floor(p.y),z:Math.floor(p.z)});

/** Arrow entities embed in terrain. Pickup is passive when the player
 * overlaps them; the next inventory snapshot is the only proof of recovery. */
export function createArrowRecovery({client,clock=Date.now}){
  const history=new Map(),read=p=>client.world.blockAt(p);
  let lastSearch=-Infinity;
  const observe=()=>{
    const now=clock(),seen=new Set();
    for(const e of client.entities?.values?.()??[]){
      if(e.name!=='arrow'||!e.position||e.ownerId==null||String(e.ownerId)!==String(client.state.entityId))continue;
      const record=history.get(e.id);seen.add(e.id);
      if(!record||distance(record.pos,e.position)>.04)history.set(e.id,{pos:{...e.position},since:now,avoidUntil:0});
    }
    for(const id of history.keys())if(!seen.has(id))history.delete(id);
    while(history.size>256)history.delete(history.keys().next().value);
  };
  const recover=o=>{
    const now=clock();
    if(now-lastSearch<1100||o.self.health<12||o.self.onGround===false||!o.inventory?.['minecraft:bow']||
      (o.inventory?.['minecraft:arrow']??0)>16)return null;
    lastSearch=now;
    const start=floor(o.self.position),targets=[];
    const threats=(o.entities??[]).filter(e=>e.name==='area_effect_cloud'||e.name==='end_crystal');
    const occupied=p=>threats.some(e=>distance(p,e.position)<(e.name==='end_crystal'?12:(e.radius||3)+2));
    for(const arrow of history.values()){
      if(now-arrow.since<650||arrow.avoidUntil>now||distance(arrow.pos,start)>42)continue;
      const base=floor(arrow.pos);
      for(const dx of [0,1,-1])for(const dz of [0,1,-1])for(const dy of [0,1,-1]){
        const p={x:base.x+dx,y:base.y+dy,z:base.z+dz};
        if(Math.hypot(p.x+.5-arrow.pos.x,p.z+.5-arrow.pos.z)>1.05||
          arrow.pos.y<p.y-.3||arrow.pos.y>p.y+1.9||occupied(p))continue;
        const ground=read({...p,y:p.y-1});
        if(!isFullBlock(ground)||ground.name!=='end_stone'||!isAir(read(p))||!isAir(read({...p,y:p.y+1})))continue;
        if(![[1,0],[-1,0],[0,1],[0,-1]].every(([x,z])=>[1,2].some(y=>isFullBlock(read({x:p.x+x,y:p.y-y,z:p.z+z})))))continue;
        if(distance(start,p)<1)continue;
        targets.push({p,arrow});
      }
    }
    if(!targets.length)return null;
    const route=planRouteToAny({start,goals:targets.slice(0,80).map(t=>t.p),getBlock:read,occupied,
      maxNodes:3200,maxDistance:44,maxDrop:2,canDig:()=>false});
    if(route.status!=='planned'||!route.steps.length)return null;
    const selected=targets.find(t=>distance(t.p,route.selectedGoal)===0);
    if(!selected)return null;
    selected.arrow.avoidUntil=now+15000;
    return {priority:100,action:{skill:'navigate',args:{...selected.p,range:0,bridge:false,excavate:false,maxDrop:2,sprintJump:false}},
      reason:'Retrieve a stationary arrow from a safe landing on the main island.'};
  };
  return {observe,recover};
}
