import {setTimeout as delay} from 'node:timers/promises';
import {perchedDragonHead} from './dragon-melee.js';
import {safeCorridor} from './movement.js';
import {traceVisibility} from './visibility.js';
import {crossesBreath,breathCoversCell} from './cloud-escape.js';

const horizontal=(p,q)=>Math.hypot(p.x-q.x,p.z-q.z);

// A short straight-line estimate, recomputed from actual motion. Do not
// extrapolate the fireball with the gravity and drag of a bow projectile.
export function incomingDragonFireball(c,position,id=null){
  const entities=[...c.entities.values()],read=p=>c.world.blockAt(p);
  const eye={...position,y:position.y+1.62},start={x:Math.floor(position.x),y:Math.floor(position.y),z:Math.floor(position.z)};
  let best=null;
  for(const e of entities){
    if(e.name!=='dragon_fireball'||e.id==null||id!=null&&String(e.id)!==String(id))continue;
    const p=e.position,sample=c.entityMotion?.sample?.(e);
    if(sample?.ageMs>350)continue;
    const v=sample?.confidence>.15?sample.velocity:e.velocity;
    if(!p||!v||![p.x,p.y,p.z,v.x,v.y,v.z].every(Number.isFinite))continue;
    const speed=Math.hypot(v.x,v.y,v.z);
    if(speed<.1||speed>4)continue;
    const t=((eye.x-p.x)*v.x+(eye.y-p.y)*v.y+(eye.z-p.z)*v.z)/(speed*speed);
    if(t<1||t>28||best&&t>=best.t)continue;
    const hit={x:p.x+v.x*t,y:p.y+v.y*t,z:p.z+v.z*t};
    if(Math.abs(hit.y-eye.y)>3||horizontal(hit,eye)>3||
       !traceVisibility({origin:eye,target:p,getBlock:read,maxDistance:40}).visible)continue;
    const h=Math.hypot(v.x,v.z);
    const side=h>.01?{x:-v.z/h,z:v.x/h}:{x:1,z:0};
    let exit=null;
    for(const sign of [1,-1]){
      const dir={x:sign*side.x,z:sign*side.z};
      const at=n=>({x:position.x+n*dir.x,z:position.z+n*dir.z});
      if(horizontal(at(1),hit)<horizontal(position,hit)||!safeCorridor(position,dir,5,read)||
         crossesBreath(position,dir,5,entities,start)||entities.some(a=>breathCoversCell(start,a)||
           a.name==='end_crystal'&&a.position&&horizontal(at(5),a.position)<12))continue;
      exit=dir;break;
    }
    if(exit)best={dir:exit,t,entityId:String(e.id),from:{...p}};
  }
  return best;
}

export async function dodgeFireball(c,id,signal){
  const step=c.state.onGround&&incomingDragonFireball(c,c.state.position,id);
  if(!step)return {ok:true,skipped:true};
  const {dir}=step;
  try{
    c.control={...dir,sprint:c.state.food>6&&!c.guarding,sneak:false,jump:false};
    for(let i=0;i<17;i++){
      await delay(50,undefined,{signal});
      if(!c.state.onGround||c.state.health<=0||!safeCorridor(c.state.position,dir,1.5,p=>c.world.blockAt(p)))break;
      const p=c.state.position,start={x:Math.floor(p.x),y:Math.floor(p.y),z:Math.floor(p.z)};
      if(crossesBreath(p,dir,1.5,c.entities.values(),start))break;
    }
  }finally{c.stopMovement();}
  return {ok:true,emergencyStep:true,fireballDodge:true};
}

/** When the head pins a player against the fountain, radial retreat can
 * run straight back into the hitbox. Find a clear tangent instead. */
export function dragonDodgeDirection({position,dragon,clouds=[],getBlock}){
  if(!position||!dragon?.position||![5,6,7].includes(dragon.metadata?.phase))return null;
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
