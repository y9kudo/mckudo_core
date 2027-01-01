import { performance } from 'node:perf_hooks';
import { personalSpaceControl, safeCorridor, travelControl } from './movement.js';
import { isFullBlock } from './navigation.js';

/** Direct steering is only appropriate for observed, level, unobstructed ground. */
export function clearFollowLane(c,position,jumpY=null){
  const s=c.state,p=jumpY===null?s.position:{...s.position,y:jumpY};
  if(!p||!position||!s.onGround&&jumpY===null||s.sleeping||s.vehicleId!=null)return false;
  if(position.y<p.y-.55||position.y>p.y+1.4)return false;
  if(position.y>p.y+.55&&!isFullBlock(c.world.blockAt({x:Math.floor(position.x),y:Math.round(p.y)-1,z:Math.floor(position.z)})))return false;
  const direction={x:position.x-p.x,z:position.z-p.z};
  const d=Math.hypot(direction.x,direction.z);
  return d<=32&&d>2.7&&safeCorridor(p,direction,Math.min(12,d-1),q=>c.world.blockAt(q));
}

/** A bounded movement lease. Re-read the UUID's entity after every physics frame.
 * Return control to the planner immediately on a slope, obstacle, loss of sight or stop. */
export async function executeFollowPlayer(c,{uuid,durationMs=3000},signal){
  if(typeof uuid!=='string'||!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(uuid))
    throw new TypeError('followPlayer needs a player UUID.');
  if(!Number.isSafeInteger(durationMs)||durationMs<100||durationMs>4000)
    throw new RangeError('followPlayer duration must be 100–4000 ms.');
  const dimension=c.state.dimension,until=performance.now()+durationMs,getBlock=p=>c.world.blockAt(p);
  let reason='replan',ticks=0,jumpY=null;
  try{
    while(performance.now()<until||(jumpY!==null&&!c.state.onGround&&performance.now()<until+700)){
      signal.throwIfAborted();
      const state=c.state,peer=c.players.entity(uuid);
      if(state.dimension!==dimension){reason='dimension';break;}
      if(state.status!=='ready'||state.health<=0||!peer?.position||peer.uuid!==uuid||peer.gameMode===3){reason='lost';break;}
      const p=state.position,to=peer.position,d=Math.hypot(p.x-to.x,p.z-to.z);
      if(d<=2.7){reason='near';break;}
      if(state.onGround)jumpY=null;
      if(!clearFollowLane(c,to,jumpY)||state.horizontalCollision){reason='terrain';break;}
      c.lookAt({...to,y:to.y+1.4},{signal});
      const nearby=[...c.entities.values()];
      const sprintJump=state.onGround&&state.food>=12&&d>=8&&
        !nearby.some(e=>e.kind==='player'&&e.uuid!==uuid&&e.position&&Math.hypot(p.x-e.position.x,p.z-e.position.z)<8)&&
        safeCorridor(p,{x:to.x-p.x,z:to.z-p.z},7,getBlock,{headroom:4});
      const control=travelControl(state,{...to,y:jumpY??p.y},getBlock,{sprint:d>=3.6,sprintJump,guarding:c.guarding});
      c.control=personalSpaceControl(state,control,nearby,getBlock,state.entityId);
      if(c.control.jump)jumpY=p.y;
      const started=performance.now();
      await c.waitFor(()=>c.state!==state||performance.now()-started>=40,{signal,event:'physics',timeoutMs:800});
      ticks++;
    }
    return {ok:true,reason,ticks};
  }finally{c.stopMovement();}
}
