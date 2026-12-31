import {planRouteToAny,isAir,isFullBlock} from '../packages/omconnect/src/navigation.js';

const cell=p=>({x:Math.floor(p.x),y:Math.floor(p.y),z:Math.floor(p.z)});
const same=(p,q)=>p.x===q.x&&p.y===q.y&&p.z===q.z;
const key=p=>[p.x,p.y,p.z].join('/');

/** Wait on solid ground near the rim when fighting with a sword. The End
 * fountain is at the origin, but its altitude and surrounding slopes vary.
 * Require actual bedrock at the central column and all sides of the rim. */
export function createPerchPosition({getBlock,clock=Date.now}){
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
  function stage(o,breath=null){
    const start=cell(o.self.position),radius=Math.hypot(start.x,start.z);
    if(o.dimension!=='minecraft:the_end'||o.self.onGround===false||o.self.health<14||radius<6||
       !['iron_sword','netherite_sword','diamond_sword'].some(n=>o.inventory?.['minecraft:'+n])||
       clock()-lastAttempt<1100)return null;
    lastAttempt=clock();
    const rim=findRim(start.y);
    if(!rim)return null;
    const clouds=o.entities.filter(e=>e.name==='area_effect_cloud'&&e.position);
    const occupied=p=>breath&&Math.hypot(p.x+.5-breath.x,p.z+.5-breath.z)<7.5||
      clouds.some(c=>Math.abs(p.y-c.position.y)<4&&
       Math.hypot(p.x+.5-c.position.x,p.z+.5-c.position.z)<(c.radius||3)+2);
    if(occupied(start))return null;
    const goals=[];
    for(let x=-5;x<=5;x++)for(let z=-5;z<=5;z++){
      const d=Math.hypot(x,z);
      if(d<4||d>5.5)continue;
      const q={x,z,y:rim.y+1};
      if((blocked.get(key(q))??0)>clock()||occupied(q))continue;
      if(getBlock({...q,y:rim.y})?.name!=='end_stone'||!isAir(getBlock(q))||!isAir(getBlock({...q,y:q.y+1})))continue;
      goals.push(q);
    }
    if(!goals.length||!isFullBlock(getBlock({...start,y:start.y-1})))return null;
    const path=planRouteToAny({start,goals,getBlock,occupied,maxNodes:5500,maxDistance:96,maxDrop:2});
    if(path.status!=='planned'||same(path.selectedGoal,start))return null;
    active=path.selectedGoal;
    if(breath||clouds.length){
      // The movement executor replans. Stop at the bend instead of asking
      // it to take a shortcut through an area-effect cloud.
      const lineOpen=q=>{
        const n=Math.max(1,Math.ceil(Math.hypot(q.x-start.x,q.z-start.z)*2));
        for(let i=1;i<=n;i++){
          if(occupied({x:start.x+(q.x-start.x)*i/n,y:start.y+(q.y-start.y)*i/n,z:start.z+(q.z-start.z)*i/n}))return false;
        }
        return true;
      };
      const bend=path.steps.map(x=>x.position).findLast(lineOpen);
      if(!bend)return null;
      active=bend;
    }
    return {priority:110,action:{skill:'navigate',args:{...active,range:0,bridge:false,excavate:false,sprintJump:false,maxDrop:2}},
      reason:'Return to a clear position near the observed fountain before the dragon lands.'};
  }
  function recordResult(e,a){
    if(!active||a?.skill!=='navigate'||!same(a.args,active))return;
    if(e.outcome==='failure')blocked.set(key(active),clock()+25000);
    active=null;
  }
  return {stage,recordResult};
}
