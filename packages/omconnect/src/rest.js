import {setTimeout as delay} from 'node:timers/promises';
import {isAir,isFullBlock} from './navigation.js';
import {ensurePlanks,ensureStation,craft} from './crafting.js';
import {editDecision, assertEdit, rememberPlacement} from './protection.js';
import {traceVisibility} from './visibility.js';
export const sleepTime=t=>Number.isInteger(t)&&t>=12541&&t<=23458;
const overworld=c=>{if(c.state.dimension!=='minecraft:overworld')throw new Error("The bed is used only in the normal world.");};
const floor=p=>Object.fromEntries(['x','y','z'].map(k=>[k,Math.floor(p[k])]));

export async function prepareBed(c,args,signal,runtime){
  overworld(c);
  const found=await c.world.findBlocks({classes:['#beds'],position:c.state.position,radius:args.localOnly===true?8:32,count:16,signal});
  for(const bed of found.blocks.filter(b=>!b.properties.occupied)){
    try{await runtime.approach(c,bed.position,signal);return {ok:true,position:bed.position,created:false};}catch{signal.throwIfAborted();}
  }
  let item=c.inventory.items().find(i=>i.name.endsWith('_bed'))?.name;
  if(!item){
    const wool=c.inventory.items().filter(i=>i.name.endsWith('_wool')).map(i=>i.name).find(n=>c.inventory.count(n)>=3);
    if(!wool)throw new Error("For a bed, you need three blocks of wool of the same color.");
    // The first workbench consumes four planks. Confirm it before
    // budgeting the three boards that must remain for the bed.
    const localOnly=args.localOnly===true;
    await ensureStation(c,{station:'crafting_table',localOnly},signal,runtime);
    await ensurePlanks(c,3,signal,runtime,localOnly);item=wool.replace(/_wool$/,'_bed');
    await craft(c,{item,count:1,localOnly},signal,runtime);
  }
  const origin=floor(c.state.position),candidates=[];
  for(const dy of [0,1,-1])for(let dx=-3;dx<=3;dx++)for(let dz=-3;dz<=3;dz++){
    const d=Math.hypot(dx,dz);
    if(d>=1&&d<=3)candidates.push({x:origin.x+dx,y:origin.y+dy,z:origin.z+dz});
  }
  const read=p=>c.world.blockAt(p);
  const free=b=>isAir(read(b))&&isAir(read({...b,y:b.y+1}))&&isFullBlock(read({...b,y:b.y-1}));
  const occupied=b=>[...c.entities.values(),c.state].some(e=>e.position&&
    Math.abs(e.position.x-(b.x+.5))<.8&&Math.abs(e.position.z-(b.z+.5))<.8&&Math.abs(e.position.y-b.y)<2);
  for(const p of candidates){
    signal.throwIfAborted();const yaw=Math.atan2(-(p.x+.5-c.state.position.x),p.z+.5-c.state.position.z)*180/Math.PI;
    const [dx,dz]=[[0,1],[-1,0],[0,-1],[1,0]][((Math.floor(yaw/90+.5)%4)+4)%4],head={x:p.x+dx,y:p.y,z:p.z+dz};
    const cells=[p,head];
    if(!cells.every(b=>editDecision(c,'place',b).allowed))continue;
    const target={x:p.x+.5,y:p.y+.001,z:p.z+.5};
    const accessible=()=>cells.every(free)&&!cells.some(occupied)&&traceVisibility({
      origin:{...c.state.position,y:c.state.position.y+1.62},target,getBlock:read,maxDistance:4.3}).visible;
    if(!accessible())continue;
    await runtime.run(c,{skill:'select',args:{item}},signal);c.stopMovement();c.lookAt(target);await c.waitForLook({signal});
    signal.throwIfAborted();
    overworld(c);
    for(const b of cells)assertEdit(c,'place',b);
    if(!accessible())throw new Error("The selected bed site changed.");
    c.write('block_place',{hand:0,location:{...p,y:p.y-1},direction:1,cursorX:.5,cursorY:1,cursorZ:.5,insideBlock:false,sequence:++c.sequence});
    await c.waitFor(()=>cells.every(b=>c.world.blockAt(b)?.name===item),{signal,event:'block',timeoutMs:3000});
    for(const b of cells)rememberPlacement(c,b);
    return {ok:true,serverConfirmed:true,position:p,head,created:true};
  }
  throw new Error("There are no two free safe cells for the bed.");
}

export async function sleep(c,args,signal,runtime){
  overworld(c);if(!sleepTime(c.time.timeOfDay))throw new Error("It's not the time to sleep.");
  const maxWaitMs=args.maxWaitMs??10000;if(!Number.isInteger(maxWaitMs)||maxWaitMs<1000||maxWaitMs>30000)throw new Error('sleep.maxWaitMs: 1000–30000.');
  const prepared=args.x===undefined?await prepareBed(c,args,signal,runtime):{position:floor(args)};
  // A usable block may be in click reach but outside the server's stricter sleep range.
  await runtime.run(c,{skill:'navigate',args:{...prepared.position,range:1,bridge:false,sprintJump:false}},signal);
  const bed=c.world.blockAt(prepared.position);if(!bed?.name.endsWith('_bed')||bed.getProperties().occupied)throw new Error("The bed is gone or busy.");
  c.stopMovement();c.lookAt({x:prepared.position.x+.5,y:prepared.position.y+.5,z:prepared.position.z+.5});await c.waitForLook({signal});
  c.write('block_place',{hand:0,location:prepared.position,direction:1,cursorX:.5,cursorY:.5,cursorZ:.5,insideBlock:false,sequence:++c.sequence});
  try{
    await c.waitFor(()=>c.state.sleeping,{event:'sleep',signal,timeoutMs:3000});
    const until=Date.now()+maxWaitMs;while(c.state.sleeping&&Date.now()<until)await delay(100,undefined,{signal});
    return {ok:true,sleepConfirmed:true,nightSkipped:!sleepTime(c.time.timeOfDay),position:prepared.position};
  }finally{
    if(c.state.sleeping&&c.client.state==='play'){c.write('entity_action',{entityId:c.state.entityId,actionId:'stop_sleeping',jumpBoost:0});await c.waitFor(()=>!c.state.sleeping,{event:'wake',timeoutMs:3000}).catch(()=>{});}
  }
}
