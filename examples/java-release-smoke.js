// Run only against a disposable, loopback-only Survival superflat server.
// The default test breaks and replaces one grass block. With --craft, use an
// oak log surface and test the inventory grid as well. No server commands.
import {setTimeout as delay} from 'node:timers/promises';
import {renderEyeFrame,eyeFramePNG} from '../src/eye-camera.js';
import {createOMConnect, detectServerVersion, JAVA_RELEASE_PROTOCOLS, NATIVE_VERSIONS, viaProxyArgs, planRouteToAny} from '../omconnect/index.js';

const [version,backend='25565',local='25568',mode]=process.argv.slice(2);
const craft=process.argv.includes('--craft');
const forest=craft&&process.argv.includes('--forest');
if(!Object.hasOwn(JAVA_RELEASE_PROTOCOLS,version))throw new Error('Specify an exact release from JAVA_RELEASES.');
const options={version,port:Number(backend),host:'127.0.0.1',username:'OmVersionTest',auth:'offline',viewDistance:4,
  ...(!NATIVE_VERSIONS.includes(version)?{viaProxy:{port:Number(local)}}:{})};
if(mode==='--args'){
  console.log(JSON.stringify(options.viaProxy?viaProxyArgs(options):[]));
  process.exit(0);
}
if(mode!=='--disposable-world')throw new Error('Pass --disposable-world to confirm the block edit.');
const c=createOMConnect(options);
const report={version,route:c.route.mode,wire:c.route.wireVersion,checked:[],warnings:[],pass:false};
c.on('warning',e=>{if(report.warnings.length<4)report.warnings.push(e.message.slice(0,160));});
const check=(name,ok)=>{if(!ok)throw new Error('Failed: '+name);report.checked.push(name);};
try{
  const probe=await detectServerVersion(options);
  report.protocol=probe.protocol;
  check('protocol',probe.protocol===JAVA_RELEASE_PROTOCOLS[version] && probe.serverName===version);
  await c.connect();
  await delay(750);
  check('survival',c.state.status==='ready'&&['survival',0].includes(c.state.gameMode)&&c.state.dimension==='minecraft:overworld');
  check('chunks',c.world.columns.size>0);
  report.recipes=c.recipeBook.snapshot();
  report.plankRecipes=c.recipeBook.recipesFor('oak_planks').filter(r=>r.executable).length;
  const start={...c.state.position};
  const feet={x:Math.floor(start.x),y:Math.floor(start.y),z:Math.floor(start.z)};
  let p={...feet,x:feet.x+3};
  if(forest){
    const goals=[];
    for(let x=-3;x<=3;x++)for(let z=-3;z<=3;z++)if(Math.max(Math.abs(x),Math.abs(z))===3){
      for(let dy=-2;dy<=2;dy++)goals.push({x:feet.x+x,y:feet.y+dy,z:feet.z+z});
    }
    const route=planRouteToAny({start:feet,goals,getBlock:q=>c.world.blockAt(q),maxDrop:1,maxNodes:1000});
    if(route.status!=='planned')throw new Error('No safe test walk from this spawn.');
    p=route.selectedGoal;
  }
  await c.execute({skill:'navigate',args:{...p,range:0,maxDrop:1,bridge:false}});
  await delay(300);
  check('walk',Math.floor(c.state.position.x)===p.x&&Math.floor(c.state.position.z)===p.z&&Math.hypot(c.state.position.x-start.x,c.state.position.z-start.z)>2);
  // Use an odd resolution so the center pixel follows the look ray.
  const support={x:p.x,y:p.y-1,z:p.z};
  const expected=c.world.blockAt(support)?.name;
  await c.execute({skill:'look',args:{x:p.x+.5,y:p.y-.5,z:p.z+.5}});
  const eye=renderEyeFrame(c,{width:65,height:37,range:12});
  const focus=eye.summary?.focus;
  check('camera',eye.status==='ready'&&focus?.kind==='block'&&focus.name===expected&&
    focus.distance>0&&focus.distance<3&&eye.labels[18*65+32]>1&&eyeFramePNG(eye).readUInt32BE(0)===0x89504e47);
  report.camera={surface:focus.name,depth:focus.distance};
  let pos={x:p.x+1,y:p.y-1,z:p.z};
  if(forest){
    const names=['oak','birch','spruce','jungle','dark_oak','acacia'].map(wood=>wood+'_log');
    const scan=await c.world.findBlocks({names,position:c.state.position,radius:48,count:128});
    // Stay beside the trunk for the pickup. Reaching a log from a ridge
    // does not imply there is a walkable path to the fallen item below it.
    const goals=[],trees=new Map();
    for(const {position:q} of scan.blocks){
      if(!['grass_block','dirt','podzol'].includes(c.world.blockAt({...q,y:q.y-1})?.name))continue;
      for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){
        const goal={x:q.x+dx,y:q.y,z:q.z+dz},id=[goal.x,goal.y,goal.z].join(',');
        if(!trees.has(id)){trees.set(id,q);goals.push(goal);}
      }
      if(goals.length>=60)break;
    }
    const at=c.state.position,start={x:Math.floor(at.x),y:Math.floor(at.y),z:Math.floor(at.z)};
    const route=goals.length&&planRouteToAny({start,goals,getBlock:q=>c.world.blockAt(q),maxDrop:1,maxNodes:3000});
    if(route.status!=='planned')throw new Error('No reachable tree next to a safe pickup position.');
    const {x,y,z}=route.selectedGoal;
    await c.execute({skill:'navigate',args:{x,y,z,range:0,maxDrop:1,bridge:false}});
    pos=trees.get([x,y,z].join(','));
  }
  const original=c.world.blockAt(pos)?.name;
  check('ground',craft?original?.endsWith('_log'):original==='grass_block'||original==='dirt');
  const item=craft?original:'dirt',before=c.inventory.count(item);
  const dig=await c.execute({skill:'dig',args:{...pos,block:'minecraft:'+original}});
  check('dig',dig.serverConfirmed&&c.world.blockAt(pos)?.name==='air');
  if(c.inventory.count(item)===before)await c.execute({skill:'collect',args:{item:'minecraft:'+item,beforeCount:before,origin:pos,timeoutMs:6000}});
  check('pickup',c.inventory.count(item)>before);
  if(craft){
    const boards=item.replace(/_log$/,'_planks');
    await c.execute({skill:'craft',args:{item:'minecraft:'+boards,count:4,gather:false}});
    check('craft_planks',c.inventory.count(boards)>=4&&c.inventory.count(item)===before);
    await c.execute({skill:'craft',args:{item:'minecraft:crafting_table',count:1,gather:false}});
    check('craft_table',c.inventory.count('crafting_table')>=1);
  }
  if(Math.floor(c.state.position.x)===pos.x&&Math.floor(c.state.position.z)===pos.z)await c.execute({skill:'navigate',args:{...p,range:0,bridge:false}});
  const material=craft?'crafting_table':'dirt',stock=c.inventory.count(material);
  const place=await c.execute({skill:'place',args:{...pos,block:'minecraft:'+material}});
  await delay(350);
  check('place',place.serverConfirmed&&c.world.blockAt(pos)?.name===material&&c.inventory.count(material)===stock-1);
  check('connected',c.state.status==='ready'&&!c.connectionAbort.signal.aborted);
  report.pass=true;
}catch(error){
  report.error=error.message;
  report.reason=c.connectionAbort.signal.reason?.message;
  process.exitCode=1;
}finally{
  report.corrections=c.metrics.corrections;
  await c.close();
  console.log(JSON.stringify(report));
}
