import {createTerrainTraveller} from './terrain-traveller.js';
import {isAir,isFullBlock,isHazard} from './navigation.js';
import {hasOpenSky} from './home-route.js';
import {endPortalDrop} from '../packages/omconnect/src/portals.js';
import {editDecision} from '../packages/omconnect/src/protection.js';

const horizontal=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
const offset=(p,x,y,z)=>({x:p.x+x,y:p.y+y,z:p.z+z});
const valid=p=>p&&['x','y','z'].every(k=>Number.isInteger(p[k])&&Math.abs(p[k])<=30000000);
const idle=reason=>({reason,action:null});
const point=p=>({x:Math.floor(p.x),y:Math.floor(p.y),z:Math.floor(p.z)});
const stone=b=>/^(?:stone|deepslate|granite|diorite|andesite|tuff|(?:cracked_|mossy_)?stone_bricks)$/.test(b?.name);
const dry=b=>b&&!isHazard(b)&&b.getProperties?.().waterlogged!==true;
const cardinal=[[1,0],[-1,0],[0,1],[0,-1]];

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
  let index=memory?.index??0,portal=memory?.portal??null;
  let pending=false,last=-Infinity,restock=null,lastScan=null,detour=null,lastDetour=-Infinity;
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
  const react=(o,home,{foraging=false}={})=>{
    if(o.dimension!=='minecraft:overworld')return idle('The survey can only run in the Overworld.');
    const p=point(o.self.position);
    if(!home)home=p;
    if(portal&&read(portal)&&read(portal).name!=='end_portal')portal=null;
    if(!portal)scan(p);
    const inv=o.inventory??{};
    if(resourceFactory&&!Object.keys(inv).some(k=>k.endsWith('_pickaxe')&&inv[k]>0)){
      restock??=resourceFactory({'minecraft:stone_pickaxe':1});
      return restock.react(o);
    }
    restock=null;
    let goal=surveyWaypoint(home,index);
    if((!portal||foraging)&&horizontal(p,goal)<32){
      index=(index+1)%surveySteps;goal=surveyWaypoint(home,index);
    }
    if(portal&&!foraging){
      const near=horizontal(p,portal);
      if(endPortalDrop(o.self.position,portal,read))return null;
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
      if(detour){
        const step=travel.react(o,detour,{vertical:horizontal(p,detour)<1.5,room:portal,
          reason:'Use the observed dry passage around an obstruction in the staircase.'});
        if(step.action)return step;
        detour=null;
      }
      const next=travel.react(o,landing,{vertical:near<80,room:portal,reason:'Approach a confirmed active End portal on a supported staircase.'});
      if(!next.action&&o.self.onGround!==false&&near<40&&p.y>landing.y+2&&clock()-lastDetour>5000){
        lastDetour=clock();
        detour=bypassPocket(p,landing,read);
        if(detour)return travel.react(o,detour,{room:portal,reason:'Find a dry pair of columns beside the blocked descent.'});
      }
      return next;
    }
    const aboveGround=hasOpenSky({position:p,getBlock:read,maxY:client.world.minY+client.world.height});
    // Terrain height at spawn does not describe the next mountain. If a
    // tunnel is roofed over, aim above the actual local ground instead.
    let surfaceY=62;
    if(!aboveGround){
      const top=Math.min(p.y+52,client.world.minY+client.world.height-1);
      for(let y=p.y+2;y<=top;y++){
        const b=read({...p,y});
        if(!b)break;
        if(isFullBlock(b)&&!/(?:_leaves|_log|_wood)$/.test(b.name))surfaceY=Math.max(surfaceY,y+1);
      }
    }
    const surface=!aboveGround&&p.y<surfaceY-1;
    if(surface){
      const d=Math.max(horizontal(p,goal),1),length=Math.max(3,Math.min(20,surfaceY-p.y));
      goal={x:p.x+Math.round((goal.x-p.x)/d*length),y:surfaceY,z:p.z+Math.round((goal.z-p.z)/d*length)};
    }
    return travel.react(o,goal,{vertical:surface,reason:surface?'Open a supported staircase to daylight.':foraging?
      'Look for supplies before returning to the observed portal.':'Survey the next strip of the stronghold ring.'});
  };
  return {react,recordResult(result,action){if(restock)restock.recordResult?.(result,action);else travel.recordResult(result,action);},
    ready:o=>o.dimension==='minecraft:overworld'&&portal&&endPortalDrop(o.self.position,portal,read)?{...portal}:null,
    exportMemory:()=>({index,portal:portal?{...portal}:null})};
}
