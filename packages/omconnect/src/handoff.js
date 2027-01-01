import { isAir, isFullBlock } from './navigation.js';
import { traceVisibility } from './visibility.js';

export const plainStack = stack=>!!stack&&stack.slot>=9&&stack.slot<=44&&!stack.raw?.components?.length&&
  !stack.raw?.removeComponents?.length&&!stack.raw?.nbtData;

const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);

/** A directed toss needs an observed receiver, a clear lane and safe landing ground. */
export function handoffTarget(c,uuid,a=c.state.position){
  const receiver=typeof uuid==='string'&&c.players.entity(uuid),b=receiver?.position;
  if(!a||!b||!uuid||receiver.uuid!==uuid||receiver.gameMode===3||!c.state.onGround||
      Math.abs(a.y-b.y)>.55||distance(a,b)<1.6||distance(a,b)>3.6)return null;
  for(const e of c.entities.values()){
    if(e.kind==='player'&&e.uuid!==uuid&&String(e.id)!==String(c.state.entityId)&&e.gameMode!==3&&
      (!e.position||Math.min(distance(a,e.position),distance(b,e.position))<4))return null;
  }
  const getBlock=p=>c.world.blockAt(p);
  const target={...b,y:b.y+.65};
  if(!traceVisibility({origin:{...a,y:a.y+1.52},target,getBlock,maxDistance:4}).visible)return null;
  for(let i=0;i<=10;i++){
    const p={x:Math.floor(a.x+(b.x-a.x)*i/10),y:Math.floor(a.y+.01),z:Math.floor(a.z+(b.z-a.z)*i/10)};
    if(!isAir(getBlock(p))||!isFullBlock(getBlock({...p,y:p.y-1})))return null;
  }
  return target;
}

export async function prepareHandoff(c,args,item,signal,select){
  const target=handoffTarget(c,args.recipient);
  if(!target)throw new Error('No safe handoff to the partner.');
  const ready=()=>c.inventory.count(item)>args.keep;
  const stack=c.inventory.items().find(s=>s.name===item&&plainStack(s));
  if(!stack||!ready())throw new Error('No ordinary spare stack for the handoff.');
  await select(c,stack,signal);
  c.lookAt(target,{signal});
  await c.waitForLook?.({signal});
  signal.throwIfAborted();
  const fresh=handoffTarget(c,args.recipient),held=c.inventory.held();
  if(!fresh||distance(fresh,target)>.45||!plainStack(held)||held.name!==item||!ready())
    throw new Error('The partner or the handoff stack changed.');
}
