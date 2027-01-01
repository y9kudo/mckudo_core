import {isAir,isFullBlock} from './navigation.js';
import {routeCanDig,bridgeMaterials} from '../packages/omconnect/src/movement.js';
import {planSafeAscent} from '../packages/omconnect/src/ascent.js';
import {editDecision} from '../packages/omconnect/src/protection.js';
import {remainingDurability} from '../packages/omconnect/src/equipment.js';

import {planIslandPearl} from '../packages/omconnect/src/fall-safety.js';

const floor=p=>({x:Math.floor(p.x),y:Math.floor(p.y),z:Math.floor(p.z)});
const stone=b=>b?.name==='end_stone';
const step=(action,reason)=>({action,priority:820,reason});

/** A new End arrival may have no walking connection to the mainland.
 * Find a shore in loaded blocks before committing any bridge material.
 * The movement executor validates every edit and waits for server confirmation.
 */
export function planEndLanding(client,observation){
  if(observation.dimension!=='minecraft:the_end'||!observation.self?.position)return null;
  const p=floor(observation.self.position);
  const read=q=>client.world.blockAt(q),support=read({...p,y:p.y-1});
  if(!isFullBlock(support)||support.name==='bedrock')return null;
  const ceiling=stone(read({...p,y:p.y+2}))||stone(read({...p,y:p.y+3}));
  const targets=observation.entities.filter(e=>e.name==='end_crystal'||e.name==='ender_dragon');
  if(!targets.length)return null;
  // Once the crystals are gone the moving dragon is no longer a useful
  // estimate of the mainland. Avoid steering back across the exit fountain.
  if(!targets.some(e=>e.name==='end_crystal')&&support.name!=='obsidian'&&
     !['cobblestone','cobbled_deepslate','dirt'].includes(support.name))return null;
  if(support.name==='obsidian'&&observation.inventory?.['minecraft:ender_pearl']>1&&
    planIslandPearl(client.state,read,client.entities.values()))
    return step({skill:'escapePearl',args:{island:true}},'Land on a wide observed End stone patch and keep one pearl for an emergency.');
  const weight=e=>e.name==='end_crystal'?4:1;
  const total=targets.reduce((n,e)=>n+weight(e),0);
  const center=axis=>targets.reduce((n,e)=>n+weight(e)*e.position[axis],0)/total;
  const toward={x:center('x'),z:center('z'),y:p.y+12};
  const directions=[[1,0],[-1,0],[0,1],[0,-1]]
    .map(([x,z])=>({x,z,advance:x*(toward.x-p.x)+z*(toward.z-p.z)}))
    .filter(d=>d.advance>0).sort((a,b)=>b.advance-a.advance);
  const canDig=routeCanDig(client,{requireHarvest:false});
  const terrain=(b,q)=>stone(b)&&canDig(b,q);
  const uses=client.inventory.items().filter(i=>i.name?.endsWith('_pickaxe'))
    .reduce((n,i)=>n+Math.max(0,remainingDurability(i,client.registry)-1),0);
  let depth=0;
  if(ceiling)for(let dy=2;dy<=22;dy++){
    const b=read({...p,y:p.y+dy});
    if(stone(b))depth=dy;
    else if(!isAir(b)||depth&&dy>depth+2)break;
  }
  // Budget three cuts per stair, a change in roof height and two cages.
  const saveTools=ceiling&&uses<=3*depth+16;
  // The outside of the island has almost no room for dodging breath.
  // Keep a roof over the approach while an inward, level tunnel has support.
  if(!saveTools&&Math.hypot(toward.x-p.x,toward.z-p.z)>58&&(ceiling||p.y<56)){
    const d=directions[0];
    const at=(n,dy=0)=>({x:p.x+n*d.x,y:p.y+dy,z:p.z+n*d.z});
    if(stone(read(at(1,-1)))&&[0,1].every(dy=>isAir(read(at(1,dy)))||terrain(read(at(1,dy)),at(1,dy)))){
      for(const dy of [1,0]){
        const q=at(1,dy);
        if(isAir(read(q)))continue;
        const clear=[[0,1,0],[1,0,0],[-1,0,0],[0,0,1],[0,0,-1]].every(([x,y,z])=>{
          const b=read({x:q.x+x,y:q.y+y,z:q.z+z});return stone(b)||isAir(b);
        });
        if(!clear)return null;
        return step({skill:'dig',args:{...q,block:'minecraft:end_stone',dropRequired:false}},
          'Open a level passage beneath the edge of the main island.');
      }
      let n=1;
      while(n<5&&stone(read(at(n+1,-1)))&&isAir(read(at(n+1)))&&isAir(read(at(n+1,1))))n++;
      return step({skill:'navigate',args:{...at(n),bridge:false,excavate:false,range:0,sprintJump:false,maxDrop:1}},
        'Move inland before climbing into the open.');
    }
  }
  const ascend=()=>{
    const plan=planSafeAscent({position:p,toward,getBlock:read,canDig:terrain,maxDetour:2});
    if(plan?.action.skill==='dig')plan.action.args.dropRequired=false;
    return plan?step(plan.action,'Climb toward open ground through verified End stone.'):null;
  };
  const wall=directions.some(d=>d.advance>=8&&[0,1].some(dy=>stone(read({x:p.x+d.x,y:p.y+dy,z:p.z+d.z}))));
  const cliff=[[1,0],[-1,0],[0,1],[0,-1]].map(([x,z])=>read({x:p.x+x,y:p.y,z:p.z+z}));
  const corner=cliff.some(b=>b?.name==='obsidian')&&cliff.filter(b=>isFullBlock(b)).length>=2;
  if(ceiling||wall||corner){
    const climb=ascend();
    if(climb)return climb;
    // The island can hang above the arrival platform without touching
    // its rim. A failed climb still leaves a two-block-high bridge lane.
  }
  if(stone(support))return null;
  const stock=bridgeMaterials(client.registry,client.inventory.items(),{
    blockAtState:id=>client.world.Block.fromStateId(id,0),reserve:client.options?.bridgeReserve??0,
    dimension:observation.dimension
  }).reduce((n,b)=>n+b.count,0);
  for(const d of directions){
    const at=(n,dy=0)=>({x:p.x+n*d.x,y:p.y+dy,z:p.z+n*d.z});
    let gap=0,landing=0;
    for(let n=1;n<=48;n++){
      const b=read(at(n,-1)),body=read(at(n)),head=read(at(n,1));
      if(stone(b)||stone(body)||stone(head)){landing=n;break;}
      if(!isAir(body)||!isAir(head))break;
      if(isAir(b)){
        if(++gap>stock||!editDecision(client,'place',at(n,-1)).allowed)break;
      }else if(!isFullBlock(b))break;
    }
    if(!landing)continue;
    if(landing===1&&(stone(read(at(1)))||stone(read(at(1,1))))){
      const climb=ascend();
      if(climb)return climb;
      continue;
    }
    const limit=stone(read(at(landing)))||stone(read(at(landing,1)))?landing-1:landing;
    if(limit<1)continue;
    const q=at(Math.min(4,limit));
    return step({skill:'navigate',args:{...q,range:0,bridge:gap>0,excavate:false,maxDrop:1,sprintJump:false}},
      'Cross toward the observed island in short, server-confirmed spans.');
  }
  return null;
}
