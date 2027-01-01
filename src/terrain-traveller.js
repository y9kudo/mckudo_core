import {planTerrainAdvance} from './terrain-advance.js';
import {isAir,isFullBlock,isHazard} from './navigation.js';
import {bridgeMaterials,groundAnchor,isRouteTerrain} from '../packages/omconnect/src/movement.js';
import {editDecision} from '../packages/omconnect/src/protection.js';
import {surfaceLanes} from '../packages/omconnect/src/surface-crossing.js';
import {hasOpenSky} from './home-route.js';
import {bedOffset,walkingCell} from '../packages/omconnect/src/ground-height.js';

const point=p=>({x:Math.floor(p.x),y:Math.floor(p.y+.001),z:Math.floor(p.z)});
const key=p=>[p.x,p.y,p.z].join('/');
const pos=a=>a.args?.position??a.args??{};
const signature=a=>a.skill+'/'+key(pos(a));
const offset=(p,y)=>({...p,y:p.y+y});
const distance=(p,q)=>Math.hypot(p.x-q.x,p.z-q.z);

/** Keep overland routes close to daylight while crossing hills. Use the
 * terrain above the agent, since the starting elevation ages quickly. */
export function surfaceCourse(p,goal,read,maxY){
  if(hasOpenSky({position:p,getBlock:read,maxY}))return {goal,vertical:false};
  let surfaceY=62;
  const top=Math.min(p.y+52,maxY-1);
  for(let y=p.y+2;y<=top;y++){
    const b=read({...p,y});
    if(!b)break;
    if(isFullBlock(b)&&!/(?:_leaves|_log|_wood)$/.test(b.name))surfaceY=Math.max(surfaceY,y+1);
  }
  if(p.y>=surfaceY-1)return {goal,vertical:false};
  const d=Math.max(distance(p,goal),1),length=Math.max(3,Math.min(20,surfaceY-p.y));
  return {goal:{x:p.x+Math.round((goal.x-p.x)/d*length),y:surfaceY,
    z:p.z+Math.round((goal.z-p.z)/d*length)},vertical:true};
}

const materials=/^(?:cobblestone|cobbled_deepslate|dirt|granite|diorite|andesite|tuff|netherrack|end_stone|blackstone)$/;
const natural=/^(?:[a-z_]+_leaves|[a-z_]+_log|snow|snow_block|sand|sandstone|gravel|clay|calcite|dripstone_block|ice|packed_ice|blue_ice|moss_block|coal_ore|iron_ore|copper_ore|deepslate_[a-z]+_ore|basalt|blackstone)$/;
const masonry=/^(?:(?:cracked_|mossy_|infested_)?stone_bricks|iron_bars|stone_brick_stairs|stone_brick_slab)$/;
const decision=(action,reason)=>({action,reason,priority:10});

// Foliage can briefly hide a pursuer. Keep the horizontal threat when it
// is at a similar elevation and let the terrain checks choose a safe step.
export function nearbyCreeper(position,entities=[]){
  return entities.filter(e=>e.name==='creeper'&&e.position&&Math.abs(e.position.y-position.y)<=4&&
    distance(position,e.position)<18).sort((a,b)=>distance(position,a.position)-distance(position,b.position))[0];
}

// A direct walk back into a pursuing creeper causes an endless retreat.
// Leave the approach corridor on the side that needs the smaller turn.
// Imminent contact still belongs to the higher-priority defence reactor.
export function bypassCreeper(start,goal,entities){
  const d=distance(start,goal);
  if(d<4)return null;
  const dx=(goal.x-start.x)/d,dz=(goal.z-start.z)/d;
  let nearest=null;
  for(const e of entities){
    if(e.name!=='creeper'||!e.position||Math.abs(e.position.y-start.y)>4)continue;
    const x=e.position.x-start.x,z=e.position.z-start.z;
    const front=x*dx+z*dz,side=z*dx-x*dz;
    if(front<-.5||front>Math.min(d+5,28)||Math.abs(side)>14||front>=(nearest?.front??Infinity))continue;
    nearest={front,side};
  }
  if(!nearest)return null;
  const forward=Math.min(13,Math.round(nearest.front-10)),side=nearest.side>=0?-17:17;
  return {x:start.x+Math.round(forward*dx-side*dz),z:start.z+Math.round(forward*dz+side*dx),y:start.y};
}

// A stale high waypoint can strand an explorer on its own tower or the
// short walkway attached to it. Use only current blocks and placement
// records. Never infer ownership from the material or a column shape.
function returnFromPillar(client,o,start,read,occupied){
  const own=client.pillarBlocks;
  if(!own?.size||o.self.health<=8)return null;
  const recorded=p=>{
    const rec=own.get(o.dimension+'/'+p.x+','+p.y+','+p.z);
    return rec&&rec.name===read(p)?.name&&isFullBlock(read(p));
  };
  const under=offset(start,-1);
  if(recorded(under)){
    const p=o.self.position;
    if(Math.hypot(p.x-start.x-.5,p.z-start.z-.5)>.19)
      return {skill:'navigate',args:{...start,range:0,bridge:false,excavate:false,sprint:false,sprintJump:false}};
    let count=0;
    for(;count<8;count++){
      const q=offset(under,-count);
      if(!recorded(q)||!isFullBlock(read(offset(q,-1)))||!editDecision(client,'dig',q).allowed||
        [[1,0],[-1,0],[0,1],[0,-1]].some(([x,z])=>{
          const b=read({...q,x:q.x+x,z:q.z+z});
          return !b||isHazard(b)||b.getProperties?.().waterlogged;
        }))break;
    }
    if(count>=3)return {skill:'descendPillar',args:{count}};
    return null;
  }
  if(![2,3,4].every(n=>isAir(read(offset(start,-n)))))return null;
  // Follow only a confirmed, continuous walkway. No new blocks or
  // excavation are allowed on the way back to the top of the tower.
  const queue=[start],seen=new Set([key(start)]);
  for(let i=0;i<queue.length&&i<128;i++){
    const p=queue[i];
    for(const [x,z] of [[1,0],[-1,0],[0,1],[0,-1]]){
      const q={x:p.x+x,y:p.y,z:p.z+z},id=key(q);
      if(seen.has(id))continue;
      seen.add(id);
      if(!isFullBlock(read(offset(q,-1)))||!isAir(read(q))||!isAir(read(offset(q,1)))||occupied(q))continue;
      if([1,2,3].every(n=>recorded(offset(q,-n))))
        return {skill:'navigate',args:{...q,range:0,bridge:false,excavate:false,sprint:false,sprintJump:false,maxDrop:1}};
      if(isAir(read(offset(q,-2))))queue.push(q);
    }
  }
  return null;
}

/** Traverse short sections of currently loaded terrain. Every proposed edit
 * is checked both here and by the executing client. Failed edges expire. */
export function createTerrainTraveller({client,clock=Date.now}){
  const rejected=new Map(),trail=new Map();
  let previous=null;
  const read=p=>client.world.blockAt(p);
  const blocked=a=>{
    const visit=a.skill==='navigate'&&trail.get(key(pos(a)));
    return (rejected.get(signature(a))??0)>clock()||!!(visit&&visit.visits>1&&clock()-visit.at<45000);
  };
  const reject=a=>{
    if(rejected.size>=128)rejected.delete(rejected.keys().next().value);
    rejected.set(signature(a),clock()+18000);
  };
  const recordResult=(result,action)=>{
    if(!action)return;
    if(result.outcome==='failure')reject(action);
  };
  function react(o,goal,{vertical=false,room=null,reserveBlocks=0,reason='Follow the observed terrain.'}={}){
    const location=o.self.position;
    const others=(o.entities??[]).filter(e=>(e.name==='player'||e.kind==='player')&&e.position&&e.id!==o.self.id).map(e=>e.position);
    const occupied=p=>others.some(q=>Math.abs(p.x+.5-q.x)<.85&&Math.abs(p.z+.5-q.z)<.85&&Math.abs(p.y-q.y)<1.9);
    if(o.dimension==='minecraft:overworld'&&!room){
      const safe=!vertical&&o.self.health>=14&&(client.selfMetadata?.air_supply??300)>=200&&
        !o.entities?.some(e=>e.hostile&&e.visible!==false&&e.position&&distance(location,e.position)<16);
      const {wet,lanes}=surfaceLanes(location,read,occupied,safe?client.state.velocity:null);
      if(wet||safe&&o.self.onGround!==false&&client.state.onGround!==false){
        const rank=p=>wet?distance(p,location)+.2*distance(p,goal):distance(p,goal);
        for(const {bank,entry,water} of lanes.sort((a,b)=>rank(a.bank)-rank(b.bank))){
          if(!wet&&distance(bank,goal)>distance(location,goal)-1.5)continue;
          // An underwater threat can be hidden from a high ledge and
          // come into view only after the swimmer has left the edge.
          if(!wet&&o.entities?.some(e=>e.position&&['drowned','guardian','elder_guardian'].includes(e.name)&&
            Math.abs(e.position.y-bank.y)<12&&water.some(q=>distance(q,e.position)<14)))continue;
          const action={skill:'swim',args:{surface:true,...(entry?{dive:true}:{}),position:bank}};
          if(!blocked(action))return decision(action,wet?'Return to a clear bank.':'Cross still water to a verified dry bank.');
        }
      }
    }
    if(o.self.onGround===false||client.state.onGround===false)return decision(null,'Wait for a stable landing before travelling.');
    const foot=walkingCell(location,read);
    if(!o.self.sleeping&&!client.state.sleeping&&foot.y>Math.floor(location.y)&&bedOffset(read(offset(foot,-1)))){
      const exits=[[1,0],[-1,0],[0,1],[0,-1]].map(([x,z])=>({x:foot.x+x,y:foot.y,z:foot.z+z}));
      for(const dy of [0,-1])for(const side of exits.sort((a,b)=>distance(a,goal)-distance(b,goal))){
        const q=offset(side,dy),support=read(offset(q,-1));
        if(occupied(q)||!isFullBlock(support)||isHazard(support)||support.getProperties?.().waterlogged||
           !isAir(read(q))||!isAir(read(side))||!isAir(read(offset(side,1))))continue;
        const walk={skill:'navigate',args:{...q,range:0,bridge:false,excavate:false,maxDrop:1,sprint:false,sprintJump:false}};
        if(!blocked(walk))return decision(walk,'Step off the bed onto a verified adjacent floor.');
      }
    }
    const start=groundAnchor(location,read)??point(location);
    if(!isFullBlock(read(offset(start,-1)))||!isAir(read(start))||!isAir(read(offset(start,1)))){
      return decision(null,'Find footing before the next section.');
    }
    const bypass=!vertical&&o.dimension==='minecraft:overworld'&&bypassCreeper(start,goal,o.entities??[]);
    if(!vertical&&!room&&!bypass&&o.dimension==='minecraft:overworld'){
      const descent=returnFromPillar(client,o,start,read,occupied);
      if(descent&&!blocked(descent))return decision(descent,'Return to the ground using confirmed personal supports.');
    }
    if(bypass){goal=bypass;reason='Move around a creeper before it can block the route.';}
    const anchor=key(start);
    if(previous!==anchor){
      previous=anchor;
      const old=trail.get(anchor);
      trail.delete(anchor);
      trail.set(anchor,{at:clock(),visits:old&&clock()-old.at<60000?old.visits+1:1});
      if(trail.size>100)trail.delete(trail.keys().next().value);
    }
    const stock=bridgeMaterials(client.registry,client.inventory.items(),{
      blockAtState:id=>client.world.Block?.fromStateId(id,0),dimension:o.dimension
    }).filter(m=>materials.test(m.name));
    const budget=stock.reduce((sum,m)=>sum+m.count,0)-reserveBlocks;
    const block=budget>0?stock[0]?.block:null;
    const canDig=(b,p)=>{
      if(!b.diggable||b.hardness<0||occupied(p))return false;
      if(!isRouteTerrain(b)&&!natural.test(b.name)&&
          !(room&&distance(p,room)<=10&&Math.abs(p.y-room.y)<=10&&masonry.test(b.name)))return false;
      return editDecision(client,'dig',p).allowed;
    };
    const vacant=p=>!occupied(p)&&editDecision(client,'place',p).allowed;
    const canPlace=p=>{
      if(!vacant(p))return false;
      if(!reserveBlocks||p.y!==start.y-1)return true;
      // Inside a tunnel the next cut can uncover the footing. Require
      // the stock reserve, but do not expect open sky beyond the wall.
      if(vertical&&[2,3,4].some(y=>isFullBlock(read(offset(start,y)))||isFullBlock(read(offset(p,y+1)))))return true;
      // A supply detour is optional. Check the far end before spending
      // the first block on a bridge over a deep valley. Recheck each step.
      const dx=p.x-start.x,dz=p.z-start.z;
      if(Math.abs(dx)+Math.abs(dz)!==1)return true;
      for(let i=0;i<=Math.min(12,budget);i++){
        const base={x:p.x+dx*i,y:p.y,z:p.z+dz*i},b=read(base);
        if(!b||isHazard(b)||b.getProperties?.().waterlogged||occupied(offset(base,1))||
          !isAir(read(offset(base,1)))||!isAir(read(offset(base,2))))return false;
        if(isFullBlock(b))return true;
        if(!isAir(b)||!vacant(base))return false;
      }
      return false;
    };
    const avoid=p=>{
      const visit=trail.get(key(p));
      return visit&&clock()-visit.at<45000?(visit.visits>1?12:.45):0;
    };
    const allowDeepStep=!!room&&vertical&&!!block&&o.dimension==='minecraft:overworld'&&o.self.health>=14&&
      !(o.entities??[]).some(e=>e.hostile&&e.position&&distance(location,e.position)<16);
    const options={start,goal,getBlock:read,vertical,allowDeepStep,canDig,block,canPlace,occupied,avoid,blocked};
    let action=planTerrainAdvance(options);
    if(!action&&block&&start.y<goal.y+2&&canPlace(start)&&[2,3].every(y=>isAir(read(offset(start,y))))){
      const rise={skill:'pillar',args:{count:1,block}};
      if(!blocked(rise))action=rise;
    }
    if(!action){
      const angle=Math.atan2(goal.z-start.z,goal.x-start.x);
      for(const a of [1.05,-1.05,1.9,-1.9]){
        const detour={x:start.x+Math.round(6*Math.cos(angle+a)),z:start.z+Math.round(6*Math.sin(angle+a)),y:goal.y};
        action=planTerrainAdvance({...options,goal:detour,avoid:p=>avoid(p)*10});
        if(action)break;
      }
    }
    if(action?.skill==='navigate'){
      const pursuit=!vertical&&!room&&o.dimension==='minecraft:overworld'&&nearbyCreeper(location,o.entities);
      const away=pursuit&&distance(action.args,pursuit.position)>distance(location,pursuit.position)+1;
      action.args.sprint=!!(bypass||away)&&o.self.food>8;
    }
    if(!action)return decision(null,'No verified continuation through the current terrain.');
    return decision(action,reason);
  }
  return {react,recordResult};
}
