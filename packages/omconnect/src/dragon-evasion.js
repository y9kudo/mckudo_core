import {setTimeout as delay} from 'node:timers/promises';
import {perchedDragonHead} from './dragon-melee.js';
import {safeCorridor} from './movement.js';

const horizontal=(p,q)=>Math.hypot(p.x-q.x,p.z-q.z);

/** When the head pins a player against the fountain, radial retreat can
 * run straight back into the hitbox. Find a clear tangent instead. */
export function dragonDodgeDirection({position,dragon,clouds=[],getBlock}){
  if(!position||!dragon?.position||![5,7].includes(dragon.metadata?.phase))return null;
  const head=perchedDragonHead(dragon);
  if(!head||Math.abs(position.y-head.y)>6)return null;
  const dx=head.x-dragon.position.x,dz=head.z-dragon.position.z,length=Math.hypot(dx,dz);
  if(length<1)return null;
  const spit={x:head.x+dx*.38,z:head.z+dz*.38};
  if(horizontal(position,head)>5.5&&horizontal(position,spit)>6)return null;
  const candidates=[];
  for(const side of [1,-1])for(const bias of [0,-.35,.35,.8,-.8]){
    const scale=length*Math.hypot(1,bias);
    const dir={x:(dx*bias-dz*side)/scale,z:(dz*bias+dx*side)/scale};
    if(!safeCorridor(position,dir,4,getBlock))continue;
    const at=t=>({x:position.x+dir.x*t,z:position.z+dir.z*t});
    if(horizontal(at(1),head)<horizontal(position,head)-.15||horizontal(at(3),dragon.position)<3.6)continue;
    if(clouds.some(c=>c.position&&Math.abs(position.y-c.position.y)<4&&
      [1,2,3,4].some(t=>horizontal(at(t),c.position)<Math.min((c.metadata?.radius||3)+1,horizontal(position,c.position)))))continue;
    candidates.push({dir,score:horizontal(at(3),head)+horizontal(at(3),spit)-Math.abs(bias)*.5});
  }
  return candidates.sort((a,b)=>b.score-a.score)[0]?.dir??null;
}

export async function dodgeDragon(c,signal){
  const entities=[...c.entities.values()];
  const dragon=entities.find(e=>e.name==='ender_dragon');
  if(!dragon||!c.state.onGround)return null;
  const read=p=>c.world.blockAt(p);
  const dir=dragonDodgeDirection({position:c.state.position,dragon,clouds:entities.filter(e=>e.name==='area_effect_cloud'),getBlock:read});
  if(!dir)return null;
  try{
    c.control={...dir,sprint:c.state.food>6&&!c.guarding,sneak:false,jump:false};
    for(let i=0;i<9;i++){
      await delay(50,undefined,{signal});
      if(!c.state.onGround||c.state.health<=0||!safeCorridor(c.state.position,dir,1.35,read))break;
    }
  }finally{c.stopMovement();}
  return {ok:true,emergencyStep:true,dragonDodge:true};
}
