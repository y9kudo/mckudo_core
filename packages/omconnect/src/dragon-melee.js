import {traceVisibility} from './visibility.js';
import {predictFallLanding} from './fall-safety.js';
import {isFullBlock} from './navigation.js';
import {remainingDurability} from './equipment.js';

// The head may only cross reach once per turn. Carry a sword as a
// fallback, and only draw a heavier plain tool before the approach.
const plain=item=>!item.raw?.nbtData&&!item.raw?.removeComponents?.length&&
  !item.raw?.components?.some(c=>c.type!=='damage');
export function preferredDragonAxe(client){
  const items=client.inventory?.items?.()??[];
  if(!client.registry?.items||!items.some(i=>i.name==='iron_sword'&&remainingDurability(i,client.registry)>0)||
     items.some(i=>['diamond_sword','netherite_sword'].includes(i.name)||i.name==='iron_sword'&&!plain(i)))return null;
  for(const name of ['netherite_axe','diamond_axe','iron_axe','stone_axe']){
    const stacks=items.filter(i=>i.name===name);
    if(stacks.length===1&&plain(stacks[0])){
      const durability=remainingDurability(stacks[0],client.registry);
      if(Number.isFinite(durability)&&durability>=6)return name;
    }
  }
  return null;
}

export function hasPreparedAxe(client){
  const held=client.inventory?.held?.();
  return !!held?.name?.endsWith('_axe')&&held.name===preferredDragonAxe(client);
}

// A wing can lift the player off the floor during a very short opening.
// Never switch weapons, jump or divert fall recovery for this opportunity.
export function shallowKnockback(client,p){
  const v=client.state?.velocity,sword=client.inventory?.held?.();
  if(client.state.gliding||!v||![v.x,v.y,v.z].every(Number.isFinite)||Math.abs(v.y)>.45||Math.hypot(v.x,v.z)>1.5||
    !['iron_sword','diamond_sword','netherite_sword'].includes(sword?.name)&&!hasPreparedAxe(client)||
    remainingDurability(sword,client.registry)<=0||client.fallSafety?.active)return false;
  const read=q=>client.world.blockAt(q);
  const landing=predictFallLanding({position:p,velocity:v},read,{maxTicks:12});
  if(!landing||landing.height>1.5)return false;
  return [[0,0],[1,0],[-1,0],[0,1],[0,-1]].every(([dx,dz])=>{
    const b=read({...landing.support,x:landing.support.x+dx,z:landing.support.z+dz});
    return isFullBlock(b)&&['end_stone','bedrock','obsidian'].includes(b.name);
  });
}

/** Approximate the vanilla head hitbox from the observed dragon body. */
export function perchedDragonHead(dragon){
  if(!dragon?.position||!Number.isFinite(dragon.yaw))return null;
  const yaw=dragon.yaw*Math.PI/180,pitch=(dragon.pitch||0)*Math.PI/180;
  return {x:dragon.position.x+Math.sin(yaw)*6.5*Math.cos(pitch),y:dragon.position.y-1+Math.sin(pitch)*6.5,z:dragon.position.z-Math.cos(yaw)*6.5*Math.cos(pitch)};
}

/** Select a visible point strictly inside the estimated one-block head.
 * Leave room for quantized rotation and movement during the next tick.
 * The head position represents the bottom of the part, not its center. */
export function swordContact(eye,head,getBlock){
  if(!head||!eye||![eye.x,eye.y,eye.z,head.x,head.y,head.z].every(Number.isFinite))return null;
  const clamp=(n,lo,hi)=>Math.min(hi,Math.max(lo,n));
  const near={x:clamp(eye.x,head.x-.32,head.x+.32),
    y:clamp(eye.y,head.y+.08,head.y+.92),z:clamp(eye.z,head.z-.32,head.z+.32)};
  const center={...head,y:head.y+.5};
  for(const target of [center,near]){
    const d=Math.hypot(eye.x-target.x,eye.y-target.y,eye.z-target.z);
    if(d>.001&&d<2.98&&traceVisibility({origin:eye,target,getBlock,maxDistance:3}).visible)return target;
  }
  return null;
}
