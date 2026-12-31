import {isAir,isFullBlock} from './navigation.js';
import {soulSandOffset} from '../packages/omconnect/src/ground-height.js';
import {bridgeMaterials} from '../packages/omconnect/src/movement.js';

const sides = p => [[1,0],[-1,0],[0,1],[0,-1]].map(([x,z])=>({...p,x:p.x+x,z:p.z+z}));
const shift = (p,dy) => ({...p,y:p.y+dy});
const brick = b => isFullBlock(b) && /^(?:minecraft:)?nether_bricks$/.test(b.name);
const walk = p => ({skill:'navigate',args:{...p,range:0,bridge:false,excavate:false,sprintJump:false,maxDrop:1}});

// Build beside a confirmed elevated walkway. Every new observation must
// still show a clear column, enough spare blocks and a two-cell landing.
export function fortressAscent(client,o,here,blocked) {
  const read=p=>client.world.blockAt(p);
  const occupied=p=>(o.entities||[]).some(e=>e.kind==='player'&&e.position&&
    Math.hypot(e.position.x-p.x-.5,e.position.z-p.z-.5)<.8&&Math.abs(e.position.y-p.y)<1.8);
  const open=p=>isAir(read(p))&&isAir(read(shift(p,1)))&&!occupied(p);
  const landing=p=>brick(read(shift(p,-1)))&&open(p);
  const safeExit=p=>landing(p)&&sides(p).some(landing);
  const own=client.pillarBlocks?.has(o.dimension+'/'+[here.x,here.y-1,here.z].join(','));
  if(o.self.onGround===false)return null;
  if(own){
    const exit=sides(here).find(p=>safeExit(p)&&!blocked(walk(p)));
    if(exit)return {action:walk(exit),reason:'Step off the confirmed column onto the observed fortress walkway.'};
  }
  if(o.self.health<14||brick(read(shift(here,-1))))return null;
  const reserve=client.options?.bridgeReserve??0;
  const materials=bridgeMaterials(client.registry,client.inventory?.items?.()||[],{reserve,dimension:o.dimension})
    .filter(m=>['cobblestone','cobbled_deepslate','netherrack','andesite','granite','diorite','stone'].includes(m.name));
  const blocks=materials.reduce((n,m)=>n+m.count,0);
  if(!blocks)return null;
  const permitted=p=>client.protection?.check({operation:'place',dimension:o.dimension,position:p,
    block:read(p),getBlock:read}).allowed!==false;
  const candidates=[];
  for(let dx=-4;dx<=4;dx++)for(let dz=-4;dz<=4;dz++){
    const distance=Math.abs(dx)+Math.abs(dz);
    if(distance>4||own&&distance)continue;
    const base={x:here.x+dx,y:here.y,z:here.z+dz};
    const floor=read(shift(base,-1)),recessed=soulSandOffset(floor)>0;
    if(!isFullBlock(floor)&&!recessed||!distance&&recessed)continue;
    const raised=isFullBlock(read(base));
    if(raised&&!materials.some(m=>m.name===read(base).name))continue;
    const start=raised?shift(base,1):base;
    if(!open(start))continue;
    for(let up=1;up<=Math.min(18,blocks);up++){
      const support=shift(start,up-1),top=shift(start,up);
      if(!permitted(support)||!isAir(read(shift(top,1)))||!isAir(read(shift(top,2)))||occupied(top))break;
      if(!sides(top).some(safeExit))continue;
      if(up===1&&!own)break;
      let action,reason;
      if(!distance){
        action={skill:'pillar',args:{count:1,block:materials[0].block}};
        reason='Climb one confirmed block beside a clear fortress landing.';
      }else if(recessed&&!raised){
        if(distance>1){
          const staging=sides(base).find(p=>open(p)&&(isFullBlock(read(shift(p,-1)))||soulSandOffset(read(shift(p,-1))))&&!blocked(walk(p)));
          if(!staging)break;
          action=walk(staging);
          reason='Approach a dry foundation beside the fortress.';
        }else{
          action={skill:'place',args:{...base,block:materials[0].block}};
          reason='Set a full foothold above the recessed shore beside the fortress.';
        }
      }else{
        action=walk(start);
        reason='Stand on the observed base of a clear column beside the fortress.';
      }
      if(!blocked(action))candidates.push({action,reason,cost:distance*4+up});
      break;
    }
  }
  const best=candidates.sort((a,b)=>a.cost-b.cost)[0];
  return best?{action:best.action,reason:best.reason}:null;
}
