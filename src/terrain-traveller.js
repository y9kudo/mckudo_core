import {planTerrainAdvance} from './terrain-advance.js';
import {isAir,isFullBlock} from './navigation.js';
import {bridgeMaterials,groundAnchor,isRouteTerrain} from '../packages/omconnect/src/movement.js';
import {editDecision} from '../packages/omconnect/src/protection.js';

const point=p=>({x:Math.floor(p.x),y:Math.floor(p.y+.001),z:Math.floor(p.z)});
const key=p=>[p.x,p.y,p.z].join('/');
const pos=a=>a.args?.position??a.args??{};
const signature=a=>a.skill+'/'+key(pos(a));
const offset=(p,y)=>({...p,y:p.y+y});
const distance=(p,q)=>Math.hypot(p.x-q.x,p.z-q.z);
const materials=/^(?:cobblestone|cobbled_deepslate|dirt|granite|diorite|andesite|tuff|netherrack|end_stone|blackstone)$/;
const natural=/^(?:[a-z_]+_leaves|[a-z_]+_log|snow|snow_block|sand|sandstone|gravel|clay|calcite|dripstone_block|ice|packed_ice|blue_ice|moss_block|coal_ore|iron_ore|copper_ore|deepslate_[a-z]+_ore|basalt|blackstone)$/;
const masonry=/^(?:(?:cracked_|mossy_|infested_)?stone_bricks|iron_bars|stone_brick_stairs|stone_brick_slab)$/;
const decision=(action,reason)=>({action,reason,priority:10});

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
  function react(o,goal,{vertical=false,room=null,reason='Follow the observed terrain.'}={}){
    const location=o.self.position;
    if(o.self.onGround===false||client.state.onGround===false)return decision(null,'Wait for a stable landing before travelling.');
    const start=groundAnchor(location,read)??point(location);
    if(!isFullBlock(read(offset(start,-1)))||!isAir(read(start))||!isAir(read(offset(start,1)))){
      return decision(null,'Find footing before the next section.');
    }
    const bypass=!vertical&&o.dimension==='minecraft:overworld'&&bypassCreeper(start,goal,o.entities??[]);
    if(bypass){goal=bypass;reason='Move around a creeper before it can block the route.';}
    const anchor=key(start);
    if(previous!==anchor){
      previous=anchor;
      const old=trail.get(anchor);
      trail.delete(anchor);
      trail.set(anchor,{at:clock(),visits:old&&clock()-old.at<60000?old.visits+1:1});
      if(trail.size>100)trail.delete(trail.keys().next().value);
    }
    const block=bridgeMaterials(client.registry,client.inventory.items(),{
      blockAtState:id=>client.world.Block?.fromStateId(id,0),dimension:o.dimension
    }).find(m=>materials.test(m.name))?.block;
    const others=(o.entities??[]).filter(e=>e.name==='player'&&e.position&&e.id!==o.self.id).map(e=>e.position);
    const occupied=p=>others.some(q=>Math.abs(p.x+.5-q.x)<.85&&Math.abs(p.z+.5-q.z)<.85&&Math.abs(p.y-q.y)<1.9);
    const canDig=(b,p)=>{
      if(!b.diggable||b.hardness<0||occupied(p))return false;
      if(!isRouteTerrain(b)&&!natural.test(b.name)&&
          !(room&&distance(p,room)<=10&&Math.abs(p.y-room.y)<=10&&masonry.test(b.name)))return false;
      return editDecision(client,'dig',p).allowed;
    };
    const canPlace=p=>!occupied(p)&&editDecision(client,'place',p).allowed;
    const avoid=p=>{
      const visit=trail.get(key(p));
      return visit&&clock()-visit.at<45000?(visit.visits>1?12:.45):0;
    };
    const options={start,goal,getBlock:read,vertical,canDig,block,canPlace,occupied,avoid,blocked};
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
    if(action?.skill==='navigate')action.args.sprint=!!bypass&&o.self.food>8;
    if(!action)return decision(null,'No verified continuation through the current terrain.');
    return decision(action,reason);
  }
  return {react,recordResult};
}
