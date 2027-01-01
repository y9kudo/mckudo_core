import {planRouteToAny,isAir,isFullBlock} from '../packages/omconnect/src/navigation.js';
import {breathCoversCell} from '../packages/omconnect/src/cloud-escape.js';
import {canApproachMelee} from './endgame.js';

const cell=p=>({x:Math.floor(p.x),y:Math.floor(p.y),z:Math.floor(p.z)});
const same=(p,q)=>p.x===q.x&&p.y===q.y&&p.z===q.z;
const key=p=>[p.x,p.y,p.z].join('/');

/** The movement executor can replan. Limit the request to a clear bend
 * when approaching either the waiting position or the head. */
export function breathRoute(o,breath=null){
  const start=cell(o.self.position);
  const clouds=o.entities.filter(e=>e.name==='area_effect_cloud'&&e.position);
  const occupied=p=>breath&&Math.hypot(p.x+.5-breath.x,p.z+.5-breath.z)<7.5||
    clouds.some(c=>breathCoversCell(p,c));
  const lineOpen=q=>{
    const n=Math.max(1,Math.ceil(Math.hypot(q.x-start.x,q.z-start.z)*2));
    for(let i=1;i<=n;i++){
      if(occupied({x:start.x+(q.x-start.x)*i/n,y:start.y+(q.y-start.y)*i/n,z:start.z+(q.z-start.z)*i/n}))return false;
    }
    return true;
  };
  const waypoint=path=>breath||clouds.length?path.steps.map(x=>x.position).findLast(lineOpen):path.selectedGoal;
  return {occupied,waypoint};
}

/** Wait on solid ground near the rim when fighting with a sword. The End
 * fountain is at the origin, but its altitude and surrounding slopes vary.
 * Require actual bedrock at the central column and all sides of the rim. */
export function createPerchPosition({getBlock,clock=Date.now,client}){
  const blocked=new Map();
  let active=null,lastAttempt=-Infinity,center=null;
  function findRim(y){
    const rock=q=>getBlock(q)?.name==='bedrock';
    const test=p=>rock(p)&&[[3,0],[-3,0],[0,3],[0,-3]].every(([x,z])=>rock({x,z,y:p.y}));
    if(center&&test(center))return center;
    for(let i=12;i>=-15;i--){
      const p={x:0,y:y+i,z:0};
      if(test(p))return center=p;
    }
    return null;
  }
  function stage(o,breath=null,outer=false){
    const start=cell(o.self.position),radius=Math.hypot(start.x,start.z);
    if(o.dimension!=='minecraft:the_end'||o.self.onGround===false||
       (outer?Math.hypot(o.self.position.x,o.self.position.z)<=8.5:radius<6||o.self.health<14&&!canApproachMelee(o,client))||
       !['iron_sword','netherite_sword','diamond_sword'].some(n=>o.inventory?.['minecraft:'+n])||
       clock()-lastAttempt<1100)return null;
    lastAttempt=clock();
    const rim=findRim(start.y);
    if(!rim)return null;
    const {occupied,waypoint}=breathRoute(o,breath);
    if(occupied(start))return null;
    const goals=[],bound=outer?9:5;
    for(let x=-bound;x<=bound;x++)for(let z=-bound;z<=bound;z++){
      const d=outer?Math.hypot(x+.5,z+.5):Math.hypot(x,z);
      if(outer?d<7.5||d>8.25:d<4||d>5.5)continue;
      // A natural fountain is often cut into a slope. When its low
      // side is covered by breath, a higher flank can still be clear.
      for(const dy of [1,2,3]){
        const q={x,z,y:rim.y+dy};
        if((blocked.get(key(q))??0)>clock()||occupied(q))continue;
        if(getBlock({...q,y:q.y-1})?.name!=='end_stone'||!isAir(getBlock(q))||!isAir(getBlock({...q,y:q.y+1})))continue;
        goals.push(q);
        break;
      }
    }
    if(!goals.length||!isFullBlock(getBlock({...start,y:start.y-1})))return null;
    const avoid=outer?q=>occupied(q)||Math.hypot(q.x+.5,q.z+.5)<7.5:occupied;
    const path=planRouteToAny({start,goals,getBlock,occupied:avoid,maxNodes:5500,maxDistance:96,maxDrop:2});
    if(path.status!=='planned'||same(path.selectedGoal,start))return null;
    active=waypoint(path);
    if(!active)return null;
    return {priority:110,action:{skill:'navigate',args:{...active,range:0,bridge:false,excavate:false,sprintJump:false,maxDrop:2}},
      reason:outer?'Hold the outer flank for a counter without chasing the head.':'Return to a clear position near the observed fountain before the dragon lands.'};
  }
  function recordResult(e,a){
    if(!active||a?.skill!=='navigate'||!same(a.args,active))return;
    if(e.outcome==='failure')blocked.set(key(active),clock()+25000);
    active=null;
  }
  return {stage,recordResult};
}
