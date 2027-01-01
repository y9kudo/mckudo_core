import {isAir,isFullBlock,isHazard} from './navigation.js';
import {soulSandOffset} from '../packages/omconnect/src/ground-height.js';

const id=p=>p.x+','+p.y+','+p.z;
const above=(p,dy)=>({...p,y:p.y+dy});
const sides=p=>[[1,0],[-1,0],[0,1],[0,-1]].map(([x,z])=>({x:p.x+x,y:p.y,z:p.z+z}));
const ground=b=>isFullBlock(b)||soulSandOffset(b)>0;
const risky=b=>!b||isHazard(b)||b.getProperties?.().waterlogged===true;
const walk=p=>({skill:'navigate',args:{...p,range:0,bridge:false,excavate:false,maxDrop:2,sprintJump:false}});

/** Search a small connected patch of terrain, then evaluate work on its
 * boundary. Return a single action: movement is still checked by OMConnect.
 * No subsequent step can rely on an edit that has not happened. */
export function planTerrainAdvance({start,goal,getBlock,vertical=false,allowDeepStep=false,canDig=()=>false,
  block,canPlace=()=>false,occupied=()=>false,avoid=()=>0,blocked=()=>false}) {
  const cache=new Map();
  const read=p=>{
    const k=id(p);
    if(!cache.has(k))cache.set(k,getBlock(p));
    return cache.get(k);
  };
  const clear=p=>isAir(read(p))&&!risky(read(p));
  const supported=p=>ground(read(above(p,-1)))&&!risky(read(above(p,-1)));
  const mayDig=p=>{
    const b=read(p);
    if(risky(b)||b.diggable===false||!canDig(b,p))return false;
    const ceiling=read(above(p,1));
    if(risky(ceiling)||/(?:sand|gravel|concrete_powder|anvil|dripstone)$/.test(ceiling.name))return false;
    return sides(p).every(q=>!risky(read(q)));
  };
  if(!supported(start)||!clear(start)||!clear(above(start,1)))return null;
  const distance=p=>Math.hypot(p.x-goal.x,p.z-goal.z);
  const altitude=p=>vertical?Math.abs(p.y-goal.y):0;
  const d=distance(start),h=altitude(start);
  const weight=vertical&&h+2>=d?1.55:.65;
  const gain=p=>d-distance(p)+(h-altitude(p))*weight;
  const frontier=[{p:start,n:0}],seen=new Set([id(start)]);
  const edge=new Map();
  let best=null;
  function offer(p,n,action,cost){
    const backtrack=action.skill==='navigate'&&id(action.args)!==id(p)?avoid(action.args):0;
    const score=gain(p)-n*.042-cost-avoid(p)-backtrack;
    if(score<=.01||score<=(best?.score??0)||blocked(action))return;
    best={score,action};
  }
  for(let i=0;i<frontier.length&&i<960;i++){
    const {p,n}=frontier[i];
    if(n)offer(p,n,walk(p),0);
    if(n>=22||distance(p)===0&&altitude(p)===0)continue;
    for(const side of sides(p)){
      let pass=false;
      for(const dy of [0,1,-1,-2]){
        const next=above(side,dy);
        if(!supported(next)||!clear(next)||!clear(above(next,1))||occupied(next))continue;
        if(dy>0&&!clear(above(p,2)))continue;
        if(dy<0&&(!clear(above(side,1))||!clear(side)||dy===-2&&!clear(above(side,-1))))continue;
        const k=id(next);
        if(!seen.has(k)){
          frontier.push({p:next,n:n+1});seen.add(k);
        }
        pass=true;break;
      }
      // A reachable floor below a waypoint need not prevent building a
      // level approach to the other side of an otherwise deep gap.
      if(!pass||vertical&&h>0||block&&isAir(read(above(side,-1)))){
        edge.set(id(p)+'/'+id(side),{from:p,side,n});
      }
    }
  }
  // Prefer a substantial verifiable walk to a speculative excavation.
  if((best?.score??0)>=5)return best.action;
  for(const {from,side,n} of edge.values()){
    // Once a skylight opens, a level advance and a step up can cost
    // exactly the same. Keep the solid foothold and finish climbing.
    const rise=!vertical&&clear(above(from,2))&&supported(above(side,1));
    // Only spend a second level when a one-step staircase would overshoot
    // the goal horizontally. A return trip may need another block.
    const deep=allowDeepStep&&vertical&&from.y-goal.y>=2&&
      from.y-goal.y>Math.abs(goal.x-from.x)+Math.abs(goal.z-from.z);
    for(const dy of deep?[-2,-1,0,1]:vertical&&start.y>goal.y?[-1,0,1]:rise?[1,0,-1]:[0,1,-1]){
      const next=above(side,dy);
      if(gain(next)<=0||occupied(next))continue;
      const base=above(next,-1),place=!supported(next);
      if(place&&(!block||dy<0||!clear(base)||!canPlace(base)))continue;
      if(place&&![above(base,-1),...sides(base)].some(q=>isFullBlock(read(q))))continue;
      if(dy===-2&&(!isFullBlock(read(base))||occupied(above(side,-1))||occupied(side)))continue;
      const cells=dy===1?[above(from,2),above(next,1),next]:
        [above(side,1),side,...(dy===-2?[above(side,-1),next]:dy<0?[next]:[])];
      const dig=cells.filter(q=>!clear(q));
      if(!dig.length&&!place||!dig.every(mayDig))continue;
      const p=dig[0];
      const action=p?{skill:'dig',args:{...p,block:'minecraft:'+read(p).name.replace(/^minecraft:/,''),dropRequired:false}}:
        {skill:'place',args:{...base,block}};
      if(blocked(action))continue;
      // Moving onto the next intact tread before finishing a descending
      // cut loses that opportunity: the tread becomes our own support.
      // Charge a full step for that approach while the goal is below.
      const shortDrop=deep&&from.y===start.y-1;
      const approach=n?(shortDrop?1+weight:vertical&&goal.y<start.y&&from.y>=start.y?1:.22):0;
      offer(next,n+1,n?walk(from):action,.095*dig.length+(place?.15:0)+approach);
    }
  }
  return best?.action??null;
}
