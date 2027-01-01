import {traceVisibility} from './visibility.js';
import {editDecision,assertEdit} from './protection.js';
import {isFullBlock} from './navigation.js';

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

const natural=b=>isFullBlock(b)&&/^(?:grass_block|dirt|coarse_dirt|stone|tuff|granite|andesite|diorite|deepslate|calcite|sand|red_sand|gravel|sandstone|terracotta|obsidian)$/.test(b.name)&&
  !b.getProperties?.().waterlogged;
const lava=b=>b?.name==='lava'&&Number(b.getProperties?.().level)===0;
const below=p=>({...p,y:p.y-1});
const horizontal=p=>[[1,0],[-1,0],[0,1],[0,-1]].map(([x,z])=>({...p,x:p.x+x,z:p.z+z}));
const clear=b=>b?.name==='air'||b?.name==='cave_air';

/** Conservative upper bound on a water source's horizontal spread.
 * Reject any downward outlet, unknown block, plant, build or protected
 * cell. A source above a second lava layer is not a harvestable floor. */
export function coolingSite(c,p){
  if(c.state.dimension!=='minecraft:overworld'||!p||!axes.every(k=>Number.isInteger(p[k])&&Math.abs(p[k])<30000000))return null;
  const read=q=>c.world.blockAt(q);
  if(!natural(read(below(p)))||!clear(read(p))||!horizontal(below(p)).some(q=>lava(read(q))))return null;
  for(const e of c.entities?.values()??[]){
    if((e.kind==='player'||e.name==='player')&&(!e.position||
      Math.hypot(e.position.x-p.x,e.position.z-p.z)<10&&Math.abs(e.position.y-p.y)<6))return null;
  }
  const queue=[{q:p,depth:0}],seen=new Set(),sources=[],harvestable=[];
  for(let i=0;i<queue.length;i++){
    const {q,depth}=queue[i],key=q.x+'/'+q.z;
    if(seen.has(key))continue;
    seen.add(key);
    const b=read(q);
    if(natural(b))continue;
    if(!clear(b)||!editDecision(c,'place',q).allowed)return null;
    const base=below(q),ground=read(base);
    if(lava(ground)){
      if(!editDecision(c,'dig',base).allowed)return null;
      sources.push(base);
      if(natural(read(below(base))))harvestable.push(base);
    }else if(!natural(ground))return null;
    if(depth<7)for(const side of horizontal(q))queue.push({q:side,depth:depth+1});
  }
  return harvestable.length?{sources,harvestable}:null;
}

export function reachablePour(c,p){
  const from=c.state.position;
  if(!from||!c.state.onGround||c.state.health<14||from.y<p.y+1||
    !natural(c.world.blockAt({x:Math.floor(from.x),y:Math.floor(from.y)-1,z:Math.floor(from.z)})))return false;
  const origin={...from,y:from.y+1.62},target={x:p.x+.5,y:p.y+.001,z:p.z+.5};
  return traceVisibility({origin,target,getBlock:q=>c.world.blockAt(q),maxDistance:4.2}).visible;
}

/** Pour from a dry ledge, wait for block evidence, and recollect the source.
 * Transformation is evidence of a deposit, never an inventory credit. */
export async function coolLava(c,args,signal,select){
  const p={x:args.x,y:args.y,z:args.z};
  if(!c.inventory.count('water_bucket')||!coolingSite(c,p)||!reachablePour(c,p))
    throw new Error('No safe, reachable lava basin and water bucket.');
  c.stopMovement();
  await select(c,'water_bucket',signal);
  c.lookAt({x:p.x+.5,y:p.y+.001,z:p.z+.5},{signal});
  await c.waitForLook?.({signal});
  signal.throwIfAborted();
  const site=coolingSite(c,p);
  if(!site||!reachablePour(c,p)||c.inventory.held()?.name!=='water_bucket')
    throw new Error('The selected lava basin, position or bucket changed.');
  assertEdit(c,'place',p);
  c.write('use_item',{hand:0,sequence:++c.sequence,rotation:{x:c.state.yaw,y:c.state.pitch}});
  const read=q=>c.world.blockAt(q);
  const converted=()=>site.sources.filter(q=>read(q)?.name==='obsidian').length;
  await c.waitFor(()=>source(read(p)),{event:'block',signal,timeoutMs:2500});
  await c.waitFor(()=>c.inventory.count('bucket')>0,{event:'inventory',signal,timeoutMs:2000});
  try{
    await c.waitFor(()=>converted()===site.sources.length,{event:'block',signal,timeoutMs:2400});
  }catch(error){
    signal.throwIfAborted();
    // Flow can split, leaving some of the original sources untouched.
    if(!error.message?.startsWith('No confirmation of event block'))throw error;
  }finally{
    if(!signal.aborted&&c.state.dimension==='minecraft:overworld'&&source(read(p))&&visibleWaterSource(c,p)){
      await fillWaterBucket(c,p,signal,select);
    }
  }
  // Inventory and world updates can arrive in separate server packets.
  // Flowing water may briefly replace the source while the pool drains.
  const drained=()=>{
    const b=read(p),level=Number(b?.getProperties?.().level);
    return c.state.dimension==='minecraft:overworld'&&
      (clear(b)||b?.name==='water'&&Number.isInteger(level)&&level>0&&level<=15);
  };
  if(c.inventory.count('water_bucket')&&!drained())
    await c.waitFor(drained,{event:'block',signal,timeoutMs:2000});
  const count=converted();
  if(!count||!c.inventory.count('water_bucket')||!drained())throw new Error('Cooling or water recovery was not confirmed.');
  return {ok:true,serverConfirmed:true,converted:count,recovered:true,position:p};
}
