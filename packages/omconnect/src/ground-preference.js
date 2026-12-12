import {isAir,isFullBlock,isHazard} from './navigation.js';

export const groundKey = p => [Math.floor(p.x),Math.floor(p.y),Math.floor(p.z)].join(',');
const sides = [[1,0],[-1,0],[0,1],[0,-1]];

/** Inspect the margins of an already supported cell. Walls are cover, not cliffs.
 * A shallow step is distinct from a drop with no known landing. */
export function footing(p,getBlock) {
  let edges=0,hazards=0,walls=0;
  for (const [dx,dz] of sides) {
    const x=p.x+dx,z=p.z+dz,y=p.y;
    const body=getBlock({x,y,z});
    if (isHazard(body)) { hazards++; continue; }
    if (isFullBlock(body)) { walls++; continue; }
    const below=getBlock({x,y:y-1,z});
    if (isHazard(below)) { hazards++; continue; }
    if (!body || !isFullBlock(below) && !(isAir(below) && isFullBlock(getBlock({x,y:y-2,z})))) edges++;
  }
  return {edges,hazards,walls,exposed:edges+hazards>0};
}

/** One cache per read view. Safety checks stay in A*, these costs only rank legal moves. */
export function groundCost(client,getBlock,avoid=new Set()) {
  const learned=client.navigationPolicy?.cost;
  if (client.options?.movementStyle==='classic') return learned;
  const cache=new Map();
  return (from,to,kind)=>{
    const value=learned ? learned(from,to,kind) : 0;
    if (!Number.isFinite(value) || value<0 || value>1000) throw new Error('edgeCost must return the number 0-1000.');
    const id=groundKey(to);
    if (!cache.has(id)) {
      const {edges,hazards,walls}=footing(to,getBlock);
      const support=getBlock({...to,y:to.y-1});
      const slow=/^(?:minecraft:)?(?:soul_sand|honey_block)$/.test(support?.name);
      const cost=edges*.48+hazards*2.5+Math.min(2,walls)*.045+(slow?1.2:0);
      if (cache.size>=8192) cache.clear();
      cache.set(id,cost);
    }
    const rise=kind==='jump'?.45:kind==='drop'?Math.min(2,(from.y-to.y)*.18):0;
    return Math.min(1000,value+cache.get(id)+rise+(avoid.has(id)?16:0));
  };
}

// A geometrically clear chord can still reverse an intentional detour around a ledge.
export function comfortableChord(position,direction,length,getBlock) {
  const d=Math.hypot(direction.x,direction.z);
  if (!d) return true;
  let previous;
  for (let i=0;i<=Math.ceil(length*3);i++) {
    const scale=Math.min(length,i/3)/d;
    const p={x:Math.floor(position.x+direction.x*scale),y:Math.round(position.y),z:Math.floor(position.z+direction.z*scale)};
    const id=groundKey(p);
    if (id===previous) continue;
    if (footing(p,getBlock).exposed) return false;
    previous=id;
  }
  return true;
}
