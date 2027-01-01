import {coolingSite,reachablePour} from '../packages/omconnect/src/water.js';
import {isAir,isFullBlock,isHazard} from './navigation.js';
import {editDecision} from '../packages/omconnect/src/protection.js';
import {createWaterSupply} from './water-supply.js';
import {createTerrainTraveller} from './terrain-traveller.js';

const distance=(p,q)=>Math.hypot(p.x-q.x,p.y-q.y,p.z-q.z);
const key=p=>[p.x,p.y,p.z].join('/');
const rim=[[1,0],[0,1],[-1,0],[0,-1]];

const rock=/^(?:stone|deepslate|dirt|grass_block|granite|andesite|diorite|tuff|calcite)$/;
const clearAir={name:'air',boundingBox:'empty',shapes:[]};
function removable(client,q,read){
  const b=read(q);
  if(!isFullBlock(b)||!b.diggable||!rock.test(b.name)||b.getProperties?.().waterlogged||
     !editDecision(client,'dig',q).allowed)return false;
  const ceiling=read({...q,y:q.y+1});
  if(!ceiling||/(?:sand|gravel|powder|anvil|dripstone)$/.test(ceiling.name))return false;
  return [ceiling,...rim.map(([dx,dz])=>read({...q,x:q.x+dx,z:q.z+dz}))]
    .every(n=>n&&!isHazard(n)&&!n.getProperties?.().waterlogged);
}

export function lookout(client,p,from){
  const read=q=>client.world.blockAt(q);
  if(reachablePour(client,p))return {position:from,ready:true};
  let best=null;
  for(let x=p.x-3;x<=p.x+3;x++)for(let z=p.z-3;z<=p.z+3;z++){
    const q={x,y:p.y+1,z};
    if(!isFullBlock(read({...q,y:p.y})))continue;
    const cuts=[q,{...q,y:q.y+1}].filter(t=>!isAir(read(t)));
    if(cuts.length&&(!cuts.every(t=>removable(client,t,read))||!client.inventory?.items))continue;
    const position={x:x+.5,y:q.y,z:z+.5};
    const d=distance(position,from),cost=d+cuts.length*3;
    if(d<=1||cost>=(best?.cost??Infinity))continue;
    // Simulate only the two headroom cells when selecting a destination.
    // The traveller still checks each cut. A real pour above requires the
    // current, unmodified observation to pass reachablePour independently.
    const world=cuts.length?{blockAt:r=>cuts.some(t=>t.x===r.x&&t.y===r.y&&t.z===r.z)?clearAir:read(r)}:client.world;
    const view={world,state:{...client.state,position,onGround:true}};
    if(!reachablePour(view,p))continue;
    best={position:q,d,cost,cuts:cuts.length,ready:false};
  }
  return best;
}

/** Prospect only loaded terrain. Prefer a dry observed deposit upstream.
 * Never infer success of cooling, digging, or a pickup from a prior plan. */
export function createLavaScout({client,clock}){
  const skipped=new Map();
  const water=createWaterSupply({client,clock});
  const travel=createTerrainTraveller({client,clock});
  let approach=null;
  let pending=false,last=-Infinity,sites=[],recent=null,pause=0;
  let filling=false,settling=null;
  function scan(from){
    if(pending||clock()-last<4500||!client.world.findBlocks)return;
    last=clock();pending=true;
    Promise.resolve(client.world.findBlocks({names:['lava'],radius:84,position:{...from},count:512}))
      .then(({blocks})=>{
        if(client.state.dimension!=='minecraft:overworld')return;
        const choices=new Map();
        for(const {position:q} of blocks){
          if(Math.abs(q.y-from.y)>48||client.world.blockAt(q)?.name!=='lava')continue;
          for(const [dx,dz] of rim){
            const ground={x:q.x+dx,y:q.y,z:q.z+dz};
            if(!isFullBlock(client.world.blockAt(ground)))continue;
            const p={...ground,y:q.y+1};
            if(isAir(client.world.blockAt(p)))choices.set(key(p),p);
          }
          if(choices.size>=64)break;
        }
        sites=[...choices.values()].sort((a,b)=>distance(a,from)-distance(b,from));
      }).catch(()=>{sites=[];}).finally(()=>{pending=false;});
  }
  function react(o){
    recent=null;filling=false;
    if(!client.state||o.dimension!=='minecraft:overworld'||o.self.onGround===false||o.self.health<14)return null;
    const from=o.self.position;
    if(o.entities?.some(e=>e.hostile&&e.position&&distance(from,e.position)<16))return null;
    if(settling&&clock()<settling.until&&distance(from,settling.p)<6&&settling.sources.some(q=>
      client.world.blockAt(q)?.name==='obsidian'&&client.world.blockAt({...q,y:q.y+1})?.name==='water')){
      return {priority:11,action:{skill:'wait',args:{durationMs:350}},
        reason:'Keep the dry ledge while water drains from the newly observed obsidian.'};
    }
    if(clock()<pause)return null;
    if(!o.inventory?.['minecraft:water_bucket']){
      const step=water.react(o);
      if(step?.action)filling=true;
      return step;
    }
    scan(from);
    let best=null;
    for(const p of sites){
      if(distance(from,p)>84||(skipped.get(key(p))??0)>clock())continue;
      const site=coolingSite(client,p);
      if(!site||Math.abs(p.y-from.y)>14&&site.harvestable.length<3)continue;
      const view=lookout(client,p,from);
      if(!view)continue;
      const score=(view.ready?1000:0)+(approach?.key===key(p)?180:0)+Math.min(12,site.harvestable.length)*4-
        distance(p,from)-Math.abs(p.y-from.y)*.65;
      if(!best||score>best.score)best={score,p,view,site};
    }
    if(!best){approach=null;return null;}
    recent=best.p;
    if(best.view.ready){
      settling={p:best.p,sources:best.site.sources,until:0};
      return {priority:11,action:{skill:'coolLava',args:{...best.p}},
        reason:'Cool an observed shallow lava lake from a dry ledge and recover the water.'};
    }
    const d=distance(from,best.view.position);
    if(approach?.key!==key(recent)||approach.best>d+1)
      approach={key:key(recent),best:d,until:clock()+45000};
    const step=clock()<approach.until&&travel.react(o,best.view.position,{vertical:true,
      reason:'Approach a dry ledge above a verified lava basin on supported steps.'});
    if(step?.action)return step;
    deferBasin();
    return null;
  }
  function deferBasin(){
    for(const q of sites){
      if(!recent||distance(recent,q)>12)continue;
      if(skipped.size>=96)skipped.delete(skipped.keys().next().value);
      skipped.set(key(q),clock()+120000);
    }
    approach=null;
  }
  return {react,recordResult(event,action){
    if(filling)water.recordResult(event);
    else travel.recordResult(event,action);
    if(action?.skill==='coolLava'){
      pause=clock()+15000;approach=null;
      if(settling&&event.outcome==='success'&&key(action.args)===key(settling.p))settling.until=clock()+5500;
    }
    if(recent&&event.outcome==='failure')deferBasin();
    recent=null;
  }};
}
