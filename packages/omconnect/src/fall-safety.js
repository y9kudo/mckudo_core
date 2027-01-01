import {isAir,isFullBlock} from './navigation.js';
import {traceProjectile} from './projectiles.js';
import {endermanGazeRisk} from './enderman-gaze.js';
import {fluidAt} from './environment.js';

const cell=p=>({x:Math.floor(p.x),y:Math.floor(p.y),z:Math.floor(p.z)});
const degrees=Math.PI/180;
const pearlProfile={speed:1.5,gravity:.03,drag:.99,waterDrag:.8};

/** Forward-only estimate. A missing chunk is not evidence of solid ground. */
function predictContact(state,getBlock,{maxTicks=45}={}){
  if(!state?.position||!state.velocity||typeof getBlock!=='function')return null;
  let p={...state.position},v={...state.velocity};
  for(let tick=1;tick<=maxTicks;tick++){
    const next={x:p.x+v.x,y:p.y+v.y,z:p.z+v.z};
    if(v.y<0){
      const foot=cell(next);
      for(let y=Math.floor(p.y);y>=Math.floor(next.y)-1;y--){
        const surfaceY=y+1,below={x:foot.x,y,z:foot.z};
        if(next.y>surfaceY+.01)continue;
        const support=getBlock(below);
        // Water can catch the feet even when a bob at the shore starts
        // below the block top, in the thin air above the liquid.
        const fluid=fluidAt(support);
        if(fluid?.kind==='water'&&!isFullBlock(support)&&next.y<=y+fluid.height)return {water:true};
        if(p.y<surfaceY-.01)continue;
        if(isFullBlock(support)&&isAir(getBlock({...below,y:y+1}))&&isAir(getBlock({...below,y:y+2})))
          return {ticks:tick,position:{x:next.x,y:surfaceY,z:next.z},support:below,block:support,height:state.position.y-surfaceY};
      }
    }
    p=next;v={x:v.x*.91,y:(v.y-.08)*.98,z:v.z*.91};
    if(p.y<0)break;
  }
  return null;
}

export function predictFallLanding(state,getBlock,options){
  const contact=predictContact(state,getBlock,options);
  return contact?.water?null:contact;
}

const safeLanding=(hit,getBlock)=>{
  if(hit?.reason!=='obstacle'||!hit.point||!isFullBlock(getBlock(hit.cell))||hit.point.y<hit.cell.y+.94)return false;
  const {x,z}=hit.point,y=hit.cell.y;
  // Require a broad, known patch to absorb pearl inaccuracy and player width.
  for(const dx of [-1,0,1])for(const dz of [-1,0,1]){
    const p={x:Math.floor(x)+dx,y,z:Math.floor(z)+dz};
    if(!isFullBlock(getBlock(p))||!isAir(getBlock({...p,y:y+1}))||!isAir(getBlock({...p,y:y+2})))return false;
  }
  return x-Math.floor(x)>.2&&x-Math.floor(x)<.8&&z-Math.floor(z)>.2&&z-Math.floor(z)<.8;
};

/** Candidate throws are simulated against observed collision blocks; no blind pearl. */
export function planIslandPearl(state,getBlock,entities=[]){
  if(state?.dimension!=='minecraft:the_end'||!state?.position||!state?.onGround||!(state.health>12))return null;
  const from=cell(state.position);
  if(getBlock({...from,y:from.y-1})?.name!=='obsidian')return null;
  const known=[...entities].filter(e=>e.position);
  const beacons=known.filter(e=>e.name==='end_crystal');
  if(!beacons.length)return null;
  const origin={...state.position,y:state.position.y+1.52};
  const center=axis=>beacons.reduce((n,e)=>n+e.position[axis],0)/beacons.length;
  const yaw0=Math.atan2(origin.x-center('x'),center('z')-origin.z)/degrees;
  for(const angle of [0,-10,10,-20,20,-30,30,-40,40]){
    const yaw=yaw0+angle,y=yaw*degrees;
    for(const pitch of [-36,-40,-45,-32,-50,-28]){
      if(endermanGazeRisk(state,{yaw,pitch},known))continue;
      const p=pitch*degrees;
      const velocity={x:-Math.sin(y)*Math.cos(p)*1.5+(state.velocity?.x||0),y:-Math.sin(p)*1.5,z:Math.cos(y)*Math.cos(p)*1.5+(state.velocity?.z||0)};
      const trace=traceProjectile({origin,velocity,profile:pearlProfile,ticks:80,getBlock});
      if(trace.status!=='blocked'||trace.ticks<14||!safeLanding(trace.collision,getBlock))continue;
      const landing=trace.collision.point,b=trace.collision.cell;
      if(getBlock(b)?.name!=='end_stone'||landing.y<origin.y-2||Math.hypot(landing.x-origin.x,landing.z-origin.z)<22)continue;
      // Leave room for spread, the player's footprint and the landing step.
      let wide=true;
      for(let dx=-2;dx<=2;dx++)for(let dz=-2;dz<=2;dz++){
        const q={x:b.x+dx,y:b.y,z:b.z+dz};
        if(getBlock(q)?.name!=='end_stone'||!isAir(getBlock({...q,y:q.y+1}))||!isAir(getBlock({...q,y:q.y+2})))wide=false;
      }
      if(!wide)continue;
      if(known.some(e=>Math.hypot(e.position.x-landing.x,e.position.z-landing.z)<
        (e.name==='area_effect_cloud'?9:e.name==='end_crystal'?12:e.name==='ender_dragon'?16:3)))continue;
      if(known.some(e=>trace.path.some(q=>Math.hypot(q.x-e.position.x,q.z-e.position.z)<(e.name==='ender_dragon'?9:1.5)&&
        Math.abs(q.y-e.position.y)<(e.name==='ender_dragon'?9:3))))continue;
      return {yaw,pitch,ticks:trace.ticks,landing,impactBlock:b};
    }
  }
  return null;
}

export function planPearlEscape(state,getBlock,{endermen=[],maxTicks=36}={}){
  if(!Array.isArray(endermen))endermen=[...endermen];
  if(!state?.position||!state.velocity||typeof getBlock!=='function')return null;
  // A teleport can cause five points of fall damage. Do not assume
  // protection enchantments or an absorption effect will cover it.
  if(state.health!=null&&!(state.health>5))return null;
  const origin={...state.position,y:state.position.y+1.52},candidates=[];
  const inherited={x:state.velocity.x||0,y:state.onGround?0:state.velocity.y||0,z:state.velocity.z||0};
  for(let yaw=-180;yaw<180;yaw+=15)for(const pitch of [12,25,38,50,62,73,82]){
    if(endermanGazeRisk(state,{yaw,pitch},endermen))continue;
    const y=yaw*degrees,p=pitch*degrees;
    const velocity={x:-Math.sin(y)*Math.cos(p)*1.5+inherited.x,y:-Math.sin(p)*1.5+inherited.y,z:Math.cos(y)*Math.cos(p)*1.5+inherited.z};
    const trace=traceProjectile({origin,velocity,profile:pearlProfile,ticks:maxTicks,getBlock});
    if(trace.status!=='blocked'||!safeLanding(trace.collision,getBlock))continue;
    const time=trace.ticks,landing=trace.collision.point;
    if(time<2||time>maxTicks||landing.y<1)continue;
    candidates.push({yaw,pitch,ticks:time,landing,impactBlock:trace.collision.cell,score:time+Math.hypot(landing.x-origin.x,landing.z-origin.z)*.03});
  }
  return candidates.sort((a,b)=>a.score-b.score)[0]||null;
}

export function decideFallRescue(state,getBlock,inventory,{highestY=state?.position?.y,endermen=[]}={}){
  if(!state?.position||!state.velocity||state.onGround||state.gliding||state.frozen||state.gameMode===1||state.gameMode===3||state.velocity.y>-.16)return null;
  // A ladder's normal downward speed is 0.15 blocks/tick. The next physics
  // tick can report -0.225 just as the player enters it; this is not a fall.
  if(state.environment?.contacts?.some(name=>['ladder','vine','scaffolding'].includes(name)))return null;
  if(state.environment?.medium==='water')return null;
  const landing=predictContact(state,getBlock);
  if(landing?.water)return null;
  const height=landing?Math.max(highestY-state.position.y+landing.height,landing.height):Infinity;
  const lateralSpeed=Math.hypot(state.velocity.x||0,state.velocity.z||0);
  if(landing&&height>8&&state.dimension==='minecraft:the_end'&&lateralSpeed>.7&&(inventory?.ender_pearl||0)>0){
    const plan=planPearlEscape(state,getBlock,{endermen});
    if(plan)return {skill:'escapePearl',args:{},reason:"Strong lateral demolition in End: Transport to a confirmed island faster than fall.",plan};
  }
  if(landing&&height>4&&state.dimension!=='minecraft:the_nether'&&(inventory?.water_bucket||0)>0&&landing.ticks>=2)return {skill:'waterClutch',args:{},reason:"Place water before dangerous landing.",landing};
  if((!landing||height>Math.max(7,(state.health??20)-2))&&(inventory?.ender_pearl||0)>0){
    const plan=planPearlEscape(state,getBlock,{endermen});
    if(plan)return {skill:'escapePearl',args:{},reason:"empt or fatal fall: Throw pearls on a confirmed site.",plan};
  }
  return null;
}
