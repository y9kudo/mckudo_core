import {isAir, isFullBlock, isHazard} from './navigation.js';

const key = p => [p.x,p.y,p.z].join(',');
const above = (p,dy) => ({...p,y:p.y+dy});
const sides = p => [[1,0],[-1,0],[0,1],[0,-1]].map(([x,z])=>({x:p.x+x,y:p.y,z:p.z+z}));
const standing = (p,getBlock) => isFullBlock(getBlock(above(p,-1))) &&
  isAir(getBlock(p)) && isAir(getBlock(above(p,1)));

// Only observed landings belong here. Failed destination coordinates are never breadcrumbs.
export function createSafeTrail(getBlock) {
  const trail = [];
  return {
    clear() { trail.length = 0; },
    observe(p) {
      if (!standing(p,getBlock)) return;
      const i = trail.findIndex(q=>key(q)===key(p));
      if (i >= 0) trail.length = i+1;
      else {
        trail.push({...p});
        if (trail.length>256) trail.shift();
      }
    },
    previous(p,unavailable) {
      for (let i=trail.length-1;i>=0;i--) {
        const q=trail[i];
        if (key(q)===key(p) || Math.hypot(p.x-q.x,p.y-q.y,p.z-q.z)>16) continue;
        if (standing(q,getBlock) && !unavailable(q)) return {...q};
      }
      return null;
    }
  };
}

/** Return one action. A flat bypass must lead to an observed climb within the search budget. */
export function planSafeAscent({position,toward,getBlock,canDig=()=>false,canPlace=()=>false,
  buildingBlock,occupied=()=>false,maxDetour=0,digCost=()=>1,lookAhead=1}) {
  const start = Object.fromEntries(['x','y','z'].map(k=>[k,Math.floor(position[k])]));
  if (toward.y<=start.y || !standing(start,getBlock)) return null;
  const safeDig = q => {
    const b=getBlock(q);
    if (!b || b.diggable===false || b.hardness<0 || isHazard(b) || !canDig(b,q)) return false;
    const ceiling=getBlock(above(q,1));
    return ceiling && !isHazard(ceiling) && !/(?:sand|gravel|concrete_powder|anvil|dripstone)$/.test(ceiling.name)
      && sides(q).every(p=>{const n=getBlock(p);return n && !isHazard(n);});
  };
  const distance = p => Math.hypot(p.x-toward.x,p.z-toward.z);
  function step(from,next,rising) {
    if (occupied(next)) return null;
    const support=above(next,-1), floor=getBlock(support), place=!isFullBlock(floor);
    if (place && !(rising && isAir(floor) && buildingBlock && canPlace(support))) return null;
    const cells = rising ? [above(from,2),above(next,1),next] : [above(next,1),next];
    const dig = cells.filter(p=>!isAir(getBlock(p)));
    if (!dig.every(safeDig)) return null;
    const first = dig[0];
    const action = first ? {skill:'dig',args:{...first,block:'minecraft:'+getBlock(first).name.replace(/^minecraft:/,'')}}
      : place ? {skill:'place',args:{...support,block:buildingBlock}}
      : {skill:'navigate',args:{...next,range:0,bridge:false,maxDrop:1}};
    const cost = dig.reduce((n,p)=>n+digCost(getBlock(p)),place?1:0);
    return {action,destination:next,cost};
  }

  // Check a few more steps beneath a wide aquifer. The nearest uphill move
  // can lead into a one-block pocket with water on every side. Only the
  // first action is issued and any changes are rechecked after it completes.
  const height=Math.min(5,Math.floor(lookAhead),toward.y-start.y);
  if(height>=2){
    const visited=new Set([key(start)]);
    let frontier=[{p:start,cost:0,first:null,path:[start]}];
    for(let n=0;n<height+16&&frontier.length&&visited.size<1200;n++){
      const next=new Map(),finish=[];
      for(const entry of frontier){
        for(const side of sides(entry.p))for(const rise of [1,0]){
          const pos=above(side,rise),id=key(pos);
          if(visited.has(id)||entry.path.some(q=>q.x===pos.x&&q.z===pos.z))continue;
          const part=step(entry.p,pos,rise);
          if(!part)continue;
          const cost=entry.cost+part.cost;
          if(next.get(id)?.cost<=cost)continue;
          const candidate={p:pos,cost,first:entry.first??part,path:[...entry.path,pos]};
          next.set(id,candidate);
          if(pos.y>=start.y+height)finish.push(candidate);
        }
      }
      if(finish.length){
        const {first}=finish.sort((a,b)=>a.cost-b.cost||distance(a.p)-distance(b.p))[0];
        return {action:first.action,destination:first.destination,reason:'Follow a supported ascent with verified headroom beyond the first step.'};
      }
      for(const id of next.keys())visited.add(id);
      frontier=[...next.values()];
    }
  }
  // Search by number of lateral moves, then by clearance work and goal distance.
  // Never plan to stand on a block removed by the proposed bypass.
  let frontier=[{p:start,first:null,cost:0,path:[key(start)]}];
  const seen=new Set([key(start)]);
  for (let depth=0;depth<=Math.min(4,maxDetour) && frontier.length;depth++) {
    const climbs=[];
    for (const {p,first,cost,path} of frontier) {
      for (const side of sides(p)) {
        if (path.includes(key(side))) continue;
        const up=step(p,above(side,1),true);
        if (up) climbs.push({first:first??up,cost:cost+up.cost,distance:distance(side)});
      }
    }
    if (climbs.length) {
      const {first}=climbs.sort((a,b)=>a.cost-b.cost || a.distance-b.distance)[0];
      return {action:first.action,destination:first.destination,reason:depth
        ? 'Move sideways on a supported passage to reach a clear ascent.'
        : 'Prepare and climb a supported step toward the surface.'};
    }
    if (depth>=maxDetour) break;
    const candidates=new Map();
    for (const {p,first,cost,path} of frontier) {
      for (const side of sides(p)) {
        const id=key(side);
        if (seen.has(id)) continue;
        const flat=step(p,side,false);
        if (!flat || candidates.get(id)?.cost<=cost+flat.cost) continue;
        candidates.set(id,{p:side,first:first??flat,cost:cost+flat.cost,path:[...path,id]});
      }
    }
    frontier=[...candidates.values()];
    for (const id of candidates.keys()) seen.add(id);
  }
  return null;
}
