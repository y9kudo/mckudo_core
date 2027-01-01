import {isAir,isFullBlock,isHazard} from './navigation.js';
import {isRouteTerrain} from '../packages/omconnect/src/movement.js';
import {fluidAt} from '../packages/omconnect/src/environment.js';

const key=p=>[p.x,p.y,p.z].join('/');
const up=(p,dy)=>({...p,y:p.y+dy});
const sides=[[1,0],[0,1],[-1,0],[0,-1]];
const masonry=/^(?:(?:cracked_|mossy_)?stone_bricks|(?:mossy_)?stone_brick_(?:slab|stairs))$/;
const dry=b=>b&&!isHazard(b)&&!fluidAt(b);

/** Seek a supported stance beside or under a buried deposit. Unlike the
 * single-step shaft heuristic this can descend first to get under a pond.
 * Only the first edge is executable. Replan from observed changes each time. */
export function planVeinAccess({start,targets,getBlock,canDig,occupied,blocked,avoid,maxNodes=720,extraTerrain}){
  const local=targets.filter(p=>Math.hypot(p.x-start.x,p.y-start.y,p.z-start.z)<=18).slice(0,12);
  if(!local.length)return null;
  const solid=p=>{const b=getBlock(p);return isFullBlock(b)&&dry(b);};
  const open=p=>{const b=getBlock(p);return isAir(b)&&dry(b);};
  if(!solid(up(start,-1))||!open(start)||!open(up(start,1)))return null;
  const goals=new Set(),diggable=new Map();
  for(const p of local){
    goals.add(key(up(p,-2)));
    for(const [dx,dz] of sides)for(const h of [0,1]){
      goals.add(key({x:p.x+dx,y:p.y-h,z:p.z+dz}));
    }
  }
  const canClear=p=>{
    const k=key(p);
    if(!diggable.has(k)){
      const b=getBlock(p);
      const safe=dry(b)&&(isRouteTerrain(b)||masonry.test(b.name)||extraTerrain?.(b))&&!occupied(p)&&canDig(p)&&
        dry(getBlock(up(p,1)))&&sides.every(([dx,dz])=>dry(getBlock({x:p.x+dx,y:p.y,z:p.z+dz})));
      diggable.set(k,!!safe);
    }
    return diggable.get(k);
  };
  const heuristic=p=>{
    let cost=Infinity;
    for(const t of local){
      const h=Math.abs(t.x-p.x)+Math.abs(t.z-p.z),v=Math.abs(t.y-1-p.y);
      cost=Math.min(cost,Math.max(h,v)+.24*v);
    }
    return cost*3;
  };
  const frontier=[{p:start,g:0,score:0,action:null}],costs=new Map([[key(start),0]]);
  for(let n=0;frontier.length&&n<maxNodes;n++){
    let index=0;
    for(let i=1;i<frontier.length;i++)if(frontier[i].score<frontier[index].score)index=i;
    const [node]=frontier.splice(index,1),p=node.p;
    if(node.g!==costs.get(key(p)))continue;
    if(goals.has(key(p)))return node.action;
    for(const [dx,dz] of sides)for(const dy of [0,-1,1]){
      const q={x:p.x+dx,y:p.y+dy,z:p.z+dz},id=key(q);
      if((costs.get(id)??Infinity)<=node.g+1||!solid(up(q,-1))||occupied(q))continue;
      const cells=dy>0?[up(p,2),up(q,1),q]:dy<0?[up(q,2),up(q,1),q]:[up(q,1),q];
      const edits=cells.filter(a=>!open(a));
      if(!edits.every(canClear))continue;
      const g=node.g+1+edits.length+Math.abs(dy)*.35+avoid(q);
      if((costs.get(id)??Infinity)<=g)continue;
      const first=edits[0];
      const action=node.action??(first?{skill:'dig',args:{...first,block:'minecraft:'+getBlock(first).name,dropRequired:false}}:
        {skill:'navigate',args:{...q,range:0,maxDrop:1,bridge:false,excavate:false,sprintJump:false}});
      if(!node.action&&blocked(action))continue;
      costs.set(id,g);
      frontier.push({p:q,g,score:g+heuristic(q),action});
    }
  }
  return null;
}
