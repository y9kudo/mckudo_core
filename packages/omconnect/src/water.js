import {traceVisibility} from './visibility.js';
import {editDecision,assertEdit} from './protection.js';

const axes=['x','y','z'];
const source=b=>b?.name==='water'&&Number(b.getProperties?.().level)===0;

/** The item-use ray hits the first source, even if a second source behind
 * it is the requested one. Do not accidentally pick up protected water. */
export function visibleWaterSource(client,p){
  if(!p||!axes.every(k=>Number.isInteger(p[k])&&Math.abs(p[k])<30000000)||
     !source(client.world.blockAt(p))||!editDecision(client,'dig',p).allowed)return false;
  const from=client.state.position;
  const origin={...from,y:from.y+1.62},target={x:p.x+.5,y:p.y+.5,z:p.z+.5};
  const getBlock=q=>{
    if(axes.every(k=>q[k]===p[k]))return {shapes:[]};
    const block=client.world.blockAt(q);
    return source(block)||block?.getProperties?.().waterlogged||block?.name==='lava'?{boundingBox:'block'}:block;
  };
  return traceVisibility({origin,target,getBlock,maxDistance:4.25}).visible;
}

export async function fillWaterBucket(c,p,signal,select){
  if(!c.inventory.count('bucket'))throw new Error('An empty bucket is required.');
  if(!visibleWaterSource(c,p))throw new Error('No reachable, permitted water source.');
  const position={x:p.x,y:p.y,z:p.z};
  c.stopMovement();
  await select(c,'bucket',signal);
  const before=c.inventory.count('water_bucket');
  c.lookAt({x:p.x+.5,y:p.y+.5,z:p.z+.5},{signal});
  await c.waitForLook?.({signal});
  signal.throwIfAborted();
  if(!visibleWaterSource(c,position)||c.inventory.held()?.name!=='bucket')throw new Error('The water source or bucket changed.');
  assertEdit(c,'dig',position);
  c.write('use_item',{hand:0,sequence:++c.sequence,rotation:{x:c.state.yaw,y:c.state.pitch}});
  await c.waitFor(()=>c.inventory.count('water_bucket')>before,{signal,event:'inventory',timeoutMs:2000});
  return {ok:true,serverConfirmed:true,position};
}
