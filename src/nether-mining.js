import {isAir,isFullBlock,isHazard,planRoute} from './navigation.js';
import {stairRise} from '../packages/omconnect/src/ground-height.js';
import {planVeinAccess} from './vein-access.js';
import {editDecision} from '../packages/omconnect/src/protection.js';

const above=(p,y)=>({...p,y:p.y+y});
const sides=[[1,0],[-1,0],[0,1],[0,-1]];
const adjacent=p=>sides.map(([dx,dz])=>({x:p.x+dx,y:p.y,z:p.z+dz}));
const nearby=[];
for(let x=-14;x<=14;x++)for(let z=-14;z<=14;z++)for(let y=-10;y<=6;y++){
  const cost=Math.hypot(x,y,z)+Math.max(0,y-2);
  if(cost<=14)nearby.push({x,y,z,cost});
}
nearby.sort((a,b)=>a.cost-b.cost);
const dry=b=>!!b&&!isHazard(b)&&b.getProperties?.().waterlogged!==true;
const rock=b=>isFullBlock(b)&&dry(b);

/** Seek a small mineral deposit from the solid side of a Nether shelf.
 * Prefer a reversible staircase to exposed travel over a lava sea. */
export function netherMiningStep({client,observation:o,start,remaining,blocked,visited,surveyFrom}){
  const quartz=remaining['minecraft:quartz'],rubble=remaining['minecraft:netherrack'];
  if(!quartz&&!rubble&&!surveyFrom||o.self.onGround===false||
      !Object.entries(o.inventory??{}).some(([item,n])=>n>0&&item.endsWith('_pickaxe')))return null;
  const read=p=>client.world.blockAt(p);
  const others=(o.entities??[]).filter(e=>(e.kind==='player'||e.name==='player')&&e.position&&e.id!==o.self.id);
  const occupied=p=>others.some(({position:q})=>Math.abs(p.x+.5-q.x)<.85&&Math.abs(p.z+.5-q.z)<.85&&Math.abs(p.y-q.y)<2);
  const floor=new Set(visited.map(p=>[p.x,p.y-1,p.z].join('/')));
  const rise=stairRise(read(above(start,-1)));
  if(rise){
    // A knockback can leave the player halfway down a fortress staircase.
    // Reach the lower floor first, or take the verified way back upstairs.
    for(const sign of [-1,1])for(let n=1;n<=16;n++){
      const p={x:start.x+sign*n*rise.x,y:start.y+sign*n,z:start.z+sign*n*rise.z};
      if(stairRise(read(above(p,-1))))continue;
      const goal=sign>0?above(p,-1):p;
      if(!rock(read(above(goal,-1))))break;
      const options={getBlock:read,occupied,maxNodes:160,maxDistance:18,maxDrop:1};
      const action={skill:'navigate',args:{...goal,range:0,bridge:false,excavate:false,maxDrop:1,sprint:false,sprintJump:false}};
      if(!blocked(action)&&planRoute({...options,start,goal}).status==='planned'&&
          planRoute({...options,start:goal,goal:start}).status==='planned'){
        return {action,priority:10,reason:'Follow the observed fortress stairs to a reversible landing.'};
      }
      break;
    }
  }
  // A thick pier may be the only supported descent. Permit plain bricks
  // only on worlds explicitly allowing structure edits, for a known vein.
  const extraTerrain=b=>b.name==='soul_soil'||b.name==='nether_bricks'&&client.protection?.structures===false;
  const safe=(p,access=false)=>{
    if(floor.has([p.x,p.y,p.z].join('/')))return false;
    const b=read(p);
    if(!b?.diggable||b.hardness<0||(!['netherrack','nether_quartz_ore'].includes(b.name)&&!(access&&extraTerrain(b)))||occupied(p))return false;
    const top=read(above(p,1));
    return dry(top)&&!/(?:gravel|sand|concrete_powder|anvil|pointed_dripstone)$/.test(top.name)&&
      adjacent(p).every(q=>dry(read(q)))&&dry(read(above(p,-1)))&&editDecision(client,'dig',p).allowed;
  };
  const faces=adjacent(start).flatMap(q=>[above(q,1),q]);
  const dig=(p,reason)=>{
    const action={skill:'dig',args:{...p,block:'minecraft:'+read(p).name}};
    if(!blocked(action))return {priority:10,action,reason};
  };
  if(surveyFrom){
    const distance=p=>Math.hypot(p.x+.5-surveyFrom.x,p.z+.5-surveyFrom.z);
    for(const q of adjacent(start).sort((a,b)=>distance(b)-distance(a))){
      if(distance(q)<=distance(start)||occupied(q)||!rock(read(above(q,-1)))||!rock(read(above(q,-2))))continue;
      const cuts=[above(q,1),q].filter(p=>!isAir(read(p)));
      if(!cuts.every(p=>safe(p)))continue;
      if(cuts.length){
        const next=dig(cuts[0],'Extend the survey tunnel while preserving the return staircase.');
        if(next)return next;
      }else{
        const action={skill:'navigate',args:{...q,range:0,bridge:false,excavate:false,maxDrop:1,sprintJump:false}};
        if(!blocked(action))return {action,priority:10,reason:'Continue the survey away from the entry portal on solid ground.'};
      }
    }
    return null;
  }
  if(quartz){
    for(const p of [above(start,2),...faces]){
      if(read(p)?.name!=='nether_quartz_ore'||!safe(p))continue;
      const immediate=dig(p,'Mine the adjacent quartz without removing the supporting floor.');
      if(immediate)return immediate;
    }
    const targets=[];
    for(const d of nearby){
      const p={x:start.x+d.x,y:start.y+d.y,z:start.z+d.z};
      if(read(p)?.name==='nether_quartz_ore'&&safe(p))targets.push(p);
      if(targets.length>=12)break;
    }
    const recent=new Set(visited.slice(-8).map(p=>[p.x,p.y,p.z].join('/')));
    const avoid=p=>{
      if(!rock(read(above(p,-2))))return Infinity;
      // The return path protects every visited floor. Do not turn the last
      // reachable ore into one of those permanent steps.
      if(targets.length===1&&read(above(p,-1))?.name==='nether_quartz_ore')return Infinity;
      return (recent.has([p.x,p.y,p.z].join('/'))?1:0)+(isAir(read(above(p,3)))?0.6:0);
    };
    const action=planVeinAccess({start,targets,getBlock:read,canDig:p=>safe(p,true),occupied,blocked,avoid,extraTerrain});
    if(action)return {priority:10,action,reason:'Approach observed quartz on solid ground with a supported return path.'};
  }
  if(rubble)for(const p of faces){
    if(read(p)?.name!=='netherrack'||!safe(p)||!rock(read(above(p,-1))))continue;
    const immediate=dig(p,'Harvest netherrack from the wall while preserving the path home.');
    if(immediate)return immediate;
  }
  return null;
}
