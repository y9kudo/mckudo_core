import {createTerrainTraveller,surfaceCourse} from './terrain-traveller.js';
import {isLogMaterial} from './taxonomy.js';
import {isAir,isFullBlock,isHazard,planRoute} from './navigation.js';
import {endPortalDrop} from '../packages/omconnect/src/portals.js';
import {editDecision} from '../packages/omconnect/src/protection.js';
import {remainingDurability} from '../packages/omconnect/src/equipment.js';

const horizontal=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
const offset=(p,x,y,z)=>({x:p.x+x,y:p.y+y,z:p.z+z});
const valid=p=>p&&['x','y','z'].every(k=>Number.isInteger(p[k])&&Math.abs(p[k])<=30000000);
const idle=reason=>({reason,action:null});
const point=p=>({x:Math.floor(p.x),y:Math.floor(p.y),z:Math.floor(p.z)});
const stone=b=>/^(?:stone|deepslate|granite|diorite|andesite|tuff|(?:cracked_|mossy_)?stone_bricks)$/.test(b?.name);
const dry=b=>b&&!isHazard(b)&&b.getProperties?.().waterlogged!==true;
const cardinal=[[1,0],[-1,0],[0,1],[0,-1]];

// Account for the table as well as the shield. Do not request a new
// mining trip just to replace an offhand item on a long survey.
function shieldMaterials(inv){
  const wood=Object.entries(inv).reduce((total,[id,n])=>
    total+n*(id.endsWith('_planks')?1:id.endsWith('bamboo_block')?2:isLogMaterial(id)?4:0),0);
  if(wood<6+(inv['minecraft:crafting_table']?0:4))return false;
  if(inv['minecraft:iron_ingot'])return true;
  return Boolean((inv['minecraft:raw_iron']||inv['minecraft:iron_ore']||inv['minecraft:deepslate_iron_ore'])&&
    (inv['minecraft:furnace']||inv['minecraft:cobblestone']>=8)&&(inv['minecraft:coal']||inv['minecraft:charcoal']));
}

// Search outward from a verified shaft. The open surface has thousands
// of branches, while an existing staircase has only a few. Check each
// reverse edge as a forward descent, including the space above a drop.
function returnSegment(start,portal,read,health,limits={},threats=[],repair=false){
  const key=p=>p.x+'/'+p.y+'/'+p.z;
  const distance=p=>Math.hypot(p.x-start.x,p.y-start.y,p.z-start.z);
  const queue=[],seen=new Set(),origins=[];
  for(let y=2;y<=12;y++)for(const [x,z] of cardinal){
    const p=offset(portal,x,y,z);
    if(endPortalDrop(p,portal,read)){
      const node={p,prev:null};
      queue.push(node);origins.push(node);seen.add(key(p));
    }
  }
  if(!origins.length)return null;
  let best=origins[0];
  for(let i=0;i<queue.length&&i<4096;i++){
    const node=queue[i],p=node.p;
    if(distance(p)<distance(best.p))best=node;
    if(!distance(p))break;
    for(const [x,z] of cardinal)for(const y of [1,0,2,-1,3,4,5,6]){
      const q=offset(p,x,y,z),id=key(q);
      if(seen.has(id)||!isFullBlock(read(offset(q,0,-1,0)))||!isAir(read(q))||!isAir(read(offset(q,0,1,0))))continue;
      if(y<0&&!isAir(read(offset(q,0,2,0))))continue;
      let clear=true;
      for(let h=2;h<=y+1;h++)if(!isAir(read(offset(p,0,h,0)))){clear=false;break;}
      if(!clear)continue;
      seen.add(id);queue.push({p:q,prev:node});
    }
  }
  const options={start,getBlock:read,maxDrop:3,maxDistance:128,maxNodes:4500,
    fallPolicy:{health,minHealthAfter:Math.max(8,limits.fallHealthReserve??0),maxDamage:Math.min(3,limits.maxFallDamage??3)}};
  let unsafeDescent=null;
  if(threats.length){
    // Route around a guard on the surface instead of walking right
    // back into its range after every successful retreat. The executor
    // replans to waypoints, so check its shortcut around each bend.
    const hazards=threats.map(q=>{
      const dist=p=>Math.hypot(p.x+.5-q.x,p.y-q.y,p.z+.5-q.z);
      return {dist,radius:Math.min(12,dist(start)-.05)};
    });
    const occupied=p=>hazards.some(h=>h.dist(p)<h.radius);
    let goal=best;
    for(let n=0;goal.prev&&n<40&&(occupied(goal.p)||distance(goal.p)<16);n++)goal=goal.prev;
    if(!occupied(goal.p)){
      const route=planRoute({...options,goal:goal.p,occupied});
      if(route.status==='planned'){
        for(let i=Math.min(15,route.steps.length-1);i>=0;i--){
          const step=route.steps[i].position;
          const direct=planRoute({...options,goal:step,maxNodes:1200});
          if(direct.status==='planned'&&direct.steps.every(s=>!occupied(s.position)))return {...step,maxDrop:3};
        }
      }
    }
    // A distant mob in a parallel cave can block the long surface
    // shortcut even when the next downward leg stays clear. Only try
    // this from the verified passage and recheck every actual step.
    if(distance(best.p)||start.y<=portal.y+12||hazards.some(h=>h.dist(start)<12))return null;
    unsafeDescent=occupied;
  }
  if(distance(best.p)){
    const path=planRoute({...options,goal:best.p});
    if(path.status!=='planned'||!path.steps.length)return null;
    return {...path.steps[Math.min(15,path.steps.length-1)].position,maxDrop:3};
  }
  let target=best;
  for(let n=0;target.prev&&n<14&&Math.abs(start.y-target.prev.p.y)<=24;n++){
    // An excavated switchback can remove earlier treads. Stop after the
    // first damaging landing and check actual health before going farther.
    const drop=target.p.y-target.prev.p.y;
    if(drop>3&&repair&&health<16){
      if(unsafeDescent)return null;
      if(target===best)return {ledge:target.prev.p};
      break;
    }
    target=target.prev;
    if(drop>3){options.maxDrop=drop;break;}
  }
  if(target===best||unsafeDescent&&target.p.y>=start.y)return null;
  const descent=planRoute({...options,goal:target.p});
  if(descent.status!=='planned'||unsafeDescent&&descent.steps.some(s=>unsafeDescent(s.position)))return null;
  return {...target.p,maxDrop:options.maxDrop};
}

// A previous descent may have cut through the floor of an earlier turn.
// First stand in a dry side pocket. Only then lower the vacated tread.
// This keeps both descents at most three blocks without mining underfoot.
function switchback(client,start,landing,read){
  const drop=start.y-landing.y;
  if(drop<4||drop>6||horizontal(start,landing)!==1||client.protection?.structures!==false||
     !client.protection.check)return null;
  const base=offset(start,0,3-drop,0),turn=Math.floor((drop-3)/2);
  const solid=q=>isFullBlock(read(q))&&dry(read(q));
  const clearable=q=>{
    const b=read(q);
    if(isAir(b))return true;
    if(!solid(q)||!b.diggable||! /^(?:stone|deepslate|tuff|granite|andesite|diorite|dirt)$/.test(b.name)||
       !editDecision(client,'dig',q).allowed)return false;
    const top=read(offset(q,0,1,0));
    return dry(top)&&!/(?:sand|gravel|anvil|concrete_powder|pointed_dripstone)$/.test(top.name)&&
      cardinal.every(([x,z])=>dry(read(offset(q,x,0,z))));
  };
  const column=(p,top)=>Array.from({length:top-p.y+1},(_,i)=>({...p,y:top-i}));
  const lower=column(base,start.y-1);
  if(!solid(offset(base,0,-1,0))||!lower.every(clearable))return null;
  for(const [x,z] of cardinal){
    const side=offset(start,x,-turn,z),pocket=column(side,start.y+1);
    if(!horizontal(side,landing)||!solid(offset(side,0,-1,0))||!pocket.every(clearable))continue;
    // Avoid opening another shaft into the pocket from above.
    if(!solid(offset(start,x,2,z)))continue;
    return ({position})=>{
      const p=point(position),beside=horizontal(p,side)===0&&p.y===side.y;
      if(!beside&&(horizontal(p,start)||p.y!==start.y))return null;
      const cells=beside?lower:pocket,goal=beside?base:side;
      if(!solid(offset(goal,0,-1,0))||!cells.every(clearable))return null;
      const dig=cells.find(q=>!isAir(read(q)));
      const action=dig?{skill:'dig',args:{...dig,block:'minecraft:'+read(dig).name,dropRequired:false}}:
        {skill:'navigate',args:{...goal,range:0,maxDrop:3,bridge:false,excavate:false,sprintJump:false}};
      if(!dig&&planRoute({start:p,goal,getBlock:read,maxDrop:3,maxDistance:3,maxNodes:48}).status!=='planned')return null;
      return {priority:15,action,reason:'Lower a side step before returning down the open shaft.'};
    };
  }
  return null;
}

// A bridge over a flooded roof has no place to start descending. Find
// a connected pair of dry columns on the bank, then descend far enough
// for a tunnel under the water. The traveller checks every individual edit.
function coastalDescent(client,p,goal,read){
  if(p.y-goal.y<12||horizontal(p,goal)>112)return null;
  let depth=0,floor=null;
  for(let y=p.y+2;y>goal.y+2;y--){
    const b=read({...goal,y});
    if(!b)return null;
    if(['water','kelp','kelp_plant','seagrass','tall_seagrass'].includes(b.name)){depth++;continue;}
    if(depth>=5&&isFullBlock(b)){floor=y;break;}
    depth=0;
  }
  if(floor===null)return null;
  const walkable=q=>isAir(read(q))&&isAir(read(offset(q,0,1,0)))&&isFullBlock(read(offset(q,0,-1,0)));
  const column=q=>{
    for(let i=1;i<=5;i++){
      const block=offset(q,0,-i,0),b=read(block);
      if(!isFullBlock(b)||!dry(b)||!b.diggable||!editDecision(client,'dig',block).allowed||
        !cardinal.every(([x,z])=>dry(read(offset(block,x,0,z)))))return false;
    }
    return true;
  };
  const queue=[p],seen=new Set([p.x+'/'+p.z]);
  for(let i=0;i<queue.length&&i<768;i++){
    const q=queue[i];
    if(column(q)&&cardinal.some(([x,z])=>{
      const other=offset(q,x,0,z);
      return walkable(other)&&column(other);
    }))return {...q,y:Math.max(goal.y,floor-2)};
    for(const [x,z] of cardinal){
      const side=offset(q,x,0,z),key=side.x+'/'+side.z;
      if(seen.has(key))continue;
      seen.add(key);
      const next=[0,1,-1].map(y=>offset(side,0,y,0)).find(walkable);
      if(next&&horizontal(next,p)<=96)queue.push(next);
    }
  }
  return null;
}

/** Look sideways for a dry pair of columns when a staircase reaches water
 * or breaks through over a cavern. Every dig still goes through the normal
 * checks for headroom, gravity, neighbours and protected positions. */
function bypassPocket(p,goal,read){
  const descent=Math.min(5,p.y-goal.y);
  if(descent<2)return null;
  const dryColumn=q=>{
    for(let i=0;i<=descent;i++){
      const cell=offset(q,0,-1-i,0),b=read(cell);
      if(!dry(b)||!isFullBlock(b)||!stone(b))return false;
      if(!cardinal.every(([x,z])=>dry(read(offset(cell,x,0,z)))))return false;
    }
    return true;
  };
  for(let r=2;r<=16;r++){
    const options=[];
    for(let i=-r;i<=r;i++)for(const [x,z] of [[r,i],[-r,i],[i,r],[i,-r]]){
      const q=offset(p,x,0,z);
      if(!dryColumn(q)||!cardinal.some(([dx,dz])=>dryColumn(offset(q,dx,0,dz))))continue;
      options.push(q);
    }
    const best=options.sort((a,b)=>horizontal(p,a)+horizontal(goal,a)-horizontal(p,b)-horizontal(goal,b))[0];
    if(best)return {...best,y:p.y-descent};
  }
  return null;
}

const innerSteps=22, surveySteps=innerSteps+880;
/** Survey two arcs near spawn, then cover the entire first Java stronghold
 * ring in alternating radial strips. The first arcs form a loop, so the
 * full sweep starts near the last waypoint without a long return trip.
 * A survey uses the local spawn bearing, never a seed or a structure map. */
export function surveyWaypoint(home,index){
  const n=index-innerSteps,step=n%10,lane=Math.floor(n/10)%88;
  const radius=n<0?(index>=6&&index<=16?1440:1280):1280+160*(lane%2?9-step:step);
  const arc=index<6?index:index<=16?11-index:n;
  const angle=Math.atan2(home.z,home.x)+(n<0?arc*Math.PI/30:2*Math.PI*lane/88);
  return {x:Math.round(Math.cos(angle)*radius),y:home.y,z:Math.round(Math.sin(angle)*radius)};
}

export function portalCenter(blocks,getBlock){
  for(const b of blocks){
    if(b.name!=='minecraft:end_portal'||!valid(b.position))continue;
    for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++){
      const center=offset(b.position,i,0,j);
      let ok=true;
      for(let x=-1;x<=1&&ok;x++)for(let z=-1;z<=1&&ok;z++){
        ok=getBlock(offset(center,x,0,z))?.name==='end_portal';
      }
      if(ok)return center;
    }
  }
  return null;
}

/** Optional surface survey for worlds with an already active End portal.
 * This only queries columns received from the server in the current dimension. */
export function createPortalSurvey({client,clock=Date.now,memory,resourceFactory}){
  if(memory&&(!Number.isInteger(memory.index)||memory.index<0||memory.index>=surveySteps||
    memory.portal!=null&&!valid(memory.portal)))throw new Error('Invalid survey checkpoint.');
  // Waypoints 0 and innerSteps coincide. On a new expedition search the
  // full depth of the first strip before revisiting the inner arc. Keep
  // saved indices stable, including those from an older arc-first search.
  let index=memory?.index??innerSteps,portal=memory?.portal??null;
  let pending=false,last=-Infinity,restock=null,lastScan=null,detour=null,lastDetour=-Infinity,repair=null;
  let lastCoast=-Infinity,restockKey=null;
  let shieldStart=-Infinity;
  const read=p=>client.world.blockAt(p);
  const travel=createTerrainTraveller({client,clock});
  const scan=p=>{
    if(pending||clock()-last<1200||lastScan&&horizontal(p,lastScan)<6&&clock()-last<6000)return;
    pending=true;last=clock();lastScan={...p};
    Promise.resolve(client.world.findBlocks({names:['end_portal'],position:p,radius:320,count:36})).then(result=>{
      if(client.state.dimension!=='minecraft:overworld')return;
      const center=portalCenter(result.blocks,read);
      if(center){portal=center;client.emit?.('planningReady');}
    }).catch(()=>{lastScan=null;}).finally(()=>{pending=false;});
  };
  // A trade or a meal may take precedence over travel. Keep observing
  // loaded chunks without choosing a movement or advancing the strip.
  const observe=o=>{
    if(o.dimension!=='minecraft:overworld'||!o.self?.position)return;
    const center=portal&&read(portal);
    if(center&&center.name!=='end_portal')portal=null;
    if(!portal&&client.world.findBlocks)scan(point(o.self.position));
  };
  const react=(o,home,{foraging=false}={})=>{
    if(o.dimension!=='minecraft:overworld')return idle('The survey can only run in the Overworld.');
    const p=point(o.self.position);
    if(!home)home=p;
    observe(o);
    const inv=o.inventory??{};
    if(portal&&!foraging&&endPortalDrop(o.self.position,portal,read))return null;
    const picks=client.registry?.items&&client.inventory?.items?.().filter(i=>i.name.endsWith('_pickaxe'));
    const life=i=>Math.max(0,remainingDurability(i,client.registry)-1);
    const uses=picks?.length?picks.reduce((n,i)=>n+life(i),0):
      Object.keys(inv).some(k=>k.endsWith('_pickaxe')&&inv[k]>0)?Infinity:0;
    // A long tunnel can exceed the original kit. Prepare a spare while a
    // little mining capacity remains, without leaving the shaft for wood.
    const spare=portal&&!foraging&&uses<24&&inv['minecraft:cobblestone']>=3&&
      (inv['minecraft:stick']>=2||Object.entries(inv).some(([k,n])=>n>0&&(isLogMaterial(k)||k.endsWith('_planks'))));
    // The wooden pickaxe is an intermediate recipe. After a distant
    // respawn, finish a usable tool and a weapon before setting out.
    const bare=!portal&&o.equipment&&Object.values(o.equipment).every(v=>!v);
    const owns=pattern=>Object.keys(inv).some(k=>inv[k]>0&&pattern.test(k));
    const woodenOnly=bare&&!owns(/:(?:stone|iron|diamond|netherite)_pickaxe$/);
    const unarmed=bare&&!owns(/_(?:sword|axe)$/);
    const ready=resourceFactory&&!portal&&!foraging&&uses&&o.equipment?.chest&&
      !o.self.shield&&!o.self.shieldAvailable&&!inv['minecraft:shield']&&
      o.self.onGround&&o.self.health>=14&&o.self.food>=14&&o.self.freeInventorySlots>=2&&
      !o.entities?.some(e=>e.hostile&&e.position&&horizontal(e.position,p)<24);
    const elapsed=clock()-shieldStart;
    const replace=ready&&(elapsed>=0&&elapsed<60000&&restockKey==='minecraft:shield/1'&&restock||
      elapsed>=180000&&shieldMaterials(inv));
    if(resourceFactory&&(!uses||spare||woodenOnly||unarmed||replace)){
      const weapon=unarmed&&uses&&!woodenOnly;
      const item=replace?'minecraft:shield':weapon?'minecraft:stone_sword':'minecraft:stone_pickaxe';
      const amount=weapon||replace?1:1+(picks?.filter(i=>i.name==='stone_pickaxe'&&life(i)>0).length??0);
      const key=item+'/'+amount;
      if(!restock||restockKey!==key){
        if(replace)shieldStart=clock();
        restock=resourceFactory({[item]:amount});
        restockKey=key;
      }
      return restock.react(o);
    }
    restock=null;
    let goal=surveyWaypoint(home,index);
    if((!portal||foraging)&&horizontal(p,goal)<32){
      index=(index+1)%surveySteps;goal=surveyWaypoint(home,index);
    }
    if(portal&&!foraging){
      const near=horizontal(p,portal);
      const ceiling=Array.from({length:10},(_,i)=>offset(portal,0,i+2,0)).find(q=>
        [[1,0],[-1,0],[0,1],[0,-1]].some(([x,z])=>isFullBlock(read(offset(q,x,0,z)))));
      const top=ceiling?ceiling.y+1:portal.y+6;
      const choices=[[1,0],[-1,0],[0,1],[0,-1]].map(([x,z])=>offset(portal,x,top-portal.y,z));
      const supports=choices.filter(q=>isFullBlock(read(offset(q,0,-1,0))));
      const landing=(supports.length?supports:choices).sort((a,b)=>horizontal(a,p)-horizontal(b,p))[0];
      const center=offset(portal,0,top-portal.y-1,0);
      if(near<=1&&p.y===top&&isFullBlock(read(offset(p,0,-1,0)))&&near>0){
        const cells=Array.from({length:top-portal.y+1},(_,j)=>offset(center,0,2-j,0));
        const obstruction=cells.find(q=>!isAir(read(q)));
        if(obstruction){
          const b=read(obstruction);
          const safe=q=>isAir(read(q))||isFullBlock(read(q))&&dry(read(q));
          const above=read(offset(obstruction,0,1,0));
          if(b?.diggable&&stone(b)&&dry(b)&&(isAir(above)||stone(above)&&dry(above))&&
             cardinal.every(([x,z])=>safe(offset(obstruction,x,0,z)))&&
             editDecision(client,'dig',obstruction).allowed&&top-obstruction.y<3){
            return {priority:10,action:{skill:'dig',args:{...obstruction,block:'minecraft:'+b.name,dropRequired:false}},
              reason:'Clear the verified central shaft while standing on the adjacent roof.'};
          }
          return idle('The shaft above the active portal cannot be opened safely here.');
        }
      }
      if(detour&&(p.y<=detour.y||clock()-lastDetour>90000))detour=null;
      if(!detour&&clock()-lastCoast>5000&&o.self.onGround!==false){
        lastCoast=clock();
        detour=coastalDescent(client,p,{...portal,y:top},read);
        if(detour)lastDetour=clock();
      }
      if(detour){
        const step=travel.react(o,detour,{vertical:horizontal(p,detour)<1.5,room:portal,
          reason:'Use the observed dry passage around an obstruction in the staircase.'});
        if(step.action)return step;
        detour=null;
      }
      // Do not tunnel across the whole survey radius. Once within the
      // coastal search area keep a dry route below the waterline.
      if(near>112||near>60&&p.y>=62){
        const course=surfaceCourse(p,landing,read,client.world.minY+client.world.height||320);
        const walk=travel.react(o,course.goal,{vertical:course.vertical,room:portal,
          reason:'Stay near the surface until the final approach to the portal.'});
        if(walk.action)return walk;
      }
      const next=travel.react(o,landing,{vertical:true,room:portal,reason:'Approach a confirmed active End portal on a supported staircase.'});
      if(!next.action&&o.self.onGround!==false&&near<40&&p.y>landing.y+2&&clock()-lastDetour>5000){
        lastDetour=clock();
        detour=bypassPocket(p,landing,read);
        if(detour)return travel.react(o,detour,{room:portal,reason:'Find a dry pair of columns beside the blocked descent.'});
      }
      return next;
    }
    const course=surfaceCourse(p,goal,read,client.world.minY+client.world.height||320);
    return travel.react(o,course.goal,{vertical:course.vertical,reason:course.vertical?'Open a supported staircase to daylight.':foraging?
      'Look for supplies before returning to the observed portal.':'Survey the next strip of the stronghold ring.'});
  };
  const recover=o=>{
    if(o.dimension!=='minecraft:overworld'||!portal||!o.self?.position||o.self.onGround===false||o.self.health<=8)
      return idle('Wait for a safe return to the surveyed portal.');
    const p=point(o.self.position);
    const threats=(o.entities??[]).filter(e=>e.kind!=='player'&&e.position&&
      ['skeleton','stray','bogged','pillager','creeper','zombie','husk','drowned','zombie_villager','spider','cave_spider'].includes(e.name)&&
      Math.abs(e.position.y-p.y)<6&&horizontal(e.position,p)<28).map(e=>e.position);
    if(repair){
      const move=repair(o.self);
      if(move)return move;
      repair=null;
    }
    const next=returnSegment(p,portal,read,o.self.health,client.options,threats,client.protection?.structures===false);
    if(next?.ledge){
      repair=switchback(client,p,next.ledge,read);
      return repair?.(o.self)??idle('No safe side step beside the damaged stair.');
    }
    if(next)return {priority:15,action:{skill:'navigate',args:{...next,range:0,bridge:false,excavate:false,sprintJump:false}},
      reason:'Retrace the observed passage to the active End gateway.'};
    if(!threats.length&&horizontal(p,portal)>40&&(!read(portal)||read(portal).name==='end_portal')){
      const course=surfaceCourse(p,portal,read,client.world.minY+client.world.height||320);
      const step=travel.react(o,course.goal,{reason:'Return across the surface toward the surveyed portal.'});
      if(step?.action?.skill==='navigate'||step?.action?.skill==='swim')return step;
    }
    return idle('No open return to the surveyed End gateway is confirmed.');
  };
  return {observe,react,recover,recordResult(result,action){if(restock)restock.recordResult?.(result,action);else travel.recordResult(result,action);},
    ready:o=>o.dimension==='minecraft:overworld'&&portal&&endPortalDrop(o.self.position,portal,read)?{...portal}:null,
    exportMemory:()=>({index,portal:portal?{...portal}:null})};
}
