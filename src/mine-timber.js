import {isAir,isFullBlock,isHazard} from './navigation.js';
import {isLogMaterial} from './taxonomy.js';
import {editDecision} from '../packages/omconnect/src/protection.js';
import {traceVisibility} from '../packages/omconnect/src/visibility.js';

const move=(q,x,y,z)=>({x:q.x+x,y:q.y+y,z:q.z+z});
const distance=(p,q)=>Math.hypot(p.x-q.x,p.y-q.y,p.z-q.z);
const dry=b=>b&&!isHazard(b)&&!b.getProperties?.().waterlogged;
const same=(a,b)=>a.x===b.x&&a.y===b.y&&a.z===b.z;

/** One missing board on a dedicated, structure-editable world. Only
 * consider the centre of a complete beam over a rail, never the deck. */
export function lastBenchPlank(client,o){
  const p=o.self.position,day=o.time?.timeOfDay,bag=o.inventory??{};
  if(client.protection?.structures!==false||!client.protection.check||
    o.dimension!=='minecraft:overworld'||!o.self.onGround||o.self.health<16||o.self.food<12||
    !(day>=0&&day<11600)||bag['minecraft:crafting_table']||!bag['minecraft:string']||
    o.world?.sampledBlocks?.some(b=>b.name==='minecraft:crafting_table'&&b.position&&distance(b.position,p)<8)||
    o.entities?.some(e=>(e.hostile||e.kind==='player'||e.name==='player')&&
      (!e.position||distance(p,e.position)<20)))return null;
  const contents=Object.entries(bag);
  if(contents.some(([id,n])=>n>0&&isLogMaterial(id))||
    contents.reduce((total,[id,n])=>total+(id.endsWith('_planks')?n:0),0)!==3)return null;
  const read=q=>client.world.blockAt(q),eye=move(p,0,1.62,0);
  const floor={x:Math.floor(p.x),y:Math.floor(p.y),z:Math.floor(p.z)};
  const candidates=[];
  for(let y=0;y<=4;y++)for(let x=-4;x<=4;x++)for(let z=-4;z<=4;z++){
    const q=move(floor,x,y,z),b=read(q);
    if(!['oak_planks','dark_oak_planks'].includes(b?.name)||!isFullBlock(b)||!dry(b)||!b.diggable)continue;
    const target=move(q,.5,.5,.5),d=distance(eye,target);
    if(d>4.25||!editDecision(client,'dig',q).allowed)continue;
    const above=read(move(q,0,1,0)),rail=read(move(q,0,-2,0));
    if(!dry(above)||!isAir(above)&&!/^(?:stone|granite|andesite|diorite|dirt|tuff|deepslate)$/.test(above.name)||
      !isAir(read(move(q,0,-1,0)))||rail?.name!=='rail'||!dry(rail)||
      !isFullBlock(read(move(q,0,-3,0))))continue;
    if(![[1,0],[-1,0],[0,1],[0,-1]].every(([dx,dz])=>dry(read(move(q,dx,0,dz)))))continue;
    const fence=b.name.replace('_planks','_fence');
    if(![[1,0],[0,1]].some(([dx,dz])=>[1,-1].every(sign=>{
      const side=move(q,dx*sign,0,dz*sign);
      return read(side)?.name===b.name&&[1,2].every(n=>read(move(side,0,-n,0))?.name===fence);
    })))continue;
    if(traceVisibility({origin:eye,target,getBlock:s=>same(s,q)?{shapes:[]}:read(s),maxDistance:4.3}).visible)
      candidates.push({d,args:{...q,block:'minecraft:'+b.name}});
  }
  return candidates.sort((a,b)=>a.d-b.d)[0]?.args??null;
}
