import { isAir, isHazard, planRoute } from '../packages/omconnect/src/navigation.js';
import { walkingCell } from '../packages/omconnect/src/ground-height.js';
import { handoffTarget } from '../packages/omconnect/src/handoff.js';
import { traceVisibility } from '../packages/omconnect/src/visibility.js';
import { editDecision } from '../packages/omconnect/src/protection.js';
import { chooseMiningTool } from '../packages/omconnect/src/equipment.js';
import { matchesSupply, shortId } from './companion-resources.js';

export const distance = (a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
export const cell = p=>({x:Math.floor(p.x),y:Math.floor(p.y),z:Math.floor(p.z)});
const center = p=>({x:p.x+.5,y:p.y+.5,z:p.z+.5});
const head = p=>({...p,y:p.y+1.55});
const key=p=>[p.x,p.y,p.z].join(',');
const nameAt=(c,p)=>shortId(c.world.blockAt(p)?.name||'');
const players=c=>[...c.entities.values()].filter(e=>e.kind==='player'&&e.position&&e.gameMode!==3);
export const canSee=(c,p)=>traceVisibility({origin:head(c.state.position),target:head(p),
  getBlock:v=>c.world.blockAt(v),maxDistance:32}).visible;

/** Select a short walking leg. The executor checks the route again against live collisions. */
export function nextLeg(c,destination,range=2,goals){
  const getBlock=p=>c.world.blockAt(p);
  const start=walkingCell(c.state.position,getBlock);
  const occupiedPlayers=players(c).map(e=>e.position);
  const occupied=p=>occupiedPlayers.some(q=>Math.abs(q.y-p.y)<1.8&&Math.hypot(q.x-p.x-.5,q.z-p.z-.5)<.8);
  const plan=planRoute({start,goal:cell(destination),goals,getBlock,occupied,range,maxNodes:420,
    maxDistance:128,maxDrop:1,allowPartial:!goals,bridgeBudget:0});
  if(plan.status!=='planned'||!plan.steps.length)return null;
  const step=plan.steps[Math.min(plan.steps.length,8)-1];
  return {skill:'navigate',args:{...step.position,range:0,bridge:false,excavate:false,maxDrop:1,creativeFlight:false}};
}

// A pickup often leaves the miner a block below the recipient. Walk to a clear
// throwing position instead of tossing the items into the side of the hole.
export function handoffLeg(c,partner){
  const p=cell(partner.position),goals=[];
  for(let x=p.x-4;x<=p.x+4;x++)for(let z=p.z-4;z<=p.z+4;z++){
    const from={x:x+.5,y:p.y,z:z+.5};
    if(handoffTarget(c,partner.uuid,from))goals.push({x,y:p.y,z});
  }
  return goals.length?nextLeg(c,goals[0],0,goals):null;
}

const drops = {
  stone:'cobblestone',deepslate:'cobbled_deepslate',dirt:'dirt',grass_block:'dirt',
  iron_ore:'raw_iron',copper_ore:'raw_copper',gold_ore:'raw_gold',coal_ore:'coal'
};
export function material(name){
  return name.endsWith('_log')?name:drops[name.replace(/^deepslate_(.+_ore)$/,'$1')];
}
function naturalTree(c,p){
  for(let dy=0;dy<=7;dy++){
    for(const [dx,dz] of [[0,0],[1,0],[-1,0],[0,1],[0,-1]]){
      if(nameAt(c,{x:p.x+dx,y:p.y+dy,z:p.z+dz}).endsWith('_leaves'))return true;
    }
    const above=nameAt(c,{...p,y:p.y+dy+1});
    if(above.endsWith('_leaves'))return true;
    if(!above.endsWith('_log'))break;
  }
  return false;
}

export function safeToHarvest(c,partner,p,expected){
  const self=c.state.position,block=c.world.blockAt(p);
  if(!partner?.position||!self||!block||!c.state.onGround||
     shortId(block.name)!==expected||!material(expected)||distance(center(p),partner.position)>9||
     distance(center(p),self)>9||p.y<Math.floor(Math.min(self.y,partner.position.y))-1||
     !editDecision(c,'dig',p).allowed)return false;
  if([self,...players(c).map(e=>e.position)].some(q=>
    Math.abs(q.x-p.x-.5)<.85&&Math.abs(q.z-p.z-.5)<.85&&p.y<q.y))return false;
  if(expected.endsWith('_log')&&!naturalTree(c,p))return false;
  const above={...p,y:p.y+1};
  if(/^(?:sand|gravel|red_sand|.*_concrete_powder|anvil|pointed_dripstone)$/.test(nameAt(c,above)))return false;
  const sides=[[0,1,0],[0,-1,0],[1,0,0],[-1,0,0],[0,0,1],[0,0,-1]]
    .map(([x,y,z])=>c.world.blockAt({x:p.x+x,y:p.y+y,z:p.z+z}));
  if(sides.some(b=>!b||isHazard(b))||!sides.some(isAir))return false;
  if(p.y<Math.floor(self.y)&&isAir(sides[1]))return false;
  if(c.registry&&!chooseMiningTool(c.registry,block,c.inventory.items(),{onGround:true,requireHarvest:true}))return false;
  return true;
}

/** The partner is the center of the work area, even when the bot is close to another deposit. */
export function harvestPlan(c,o,partner,group,avoid){
  const origin=cell(c.state.position),candidates=new Map();
  const add=(p,name)=>{
    const drop=material(name);
    if(!drop||!matchesSupply(drop,group)||avoid.has(key(p)))return;
    candidates.set(key(p),{p,name,d:distance(center(p),head(c.state.position))});
  };
  for(const b of o.world?.sampledBlocks??[])add(cell(b.position),shortId(b.name));
  // Soil can be absent from the adapter's mineral and timber samples.
  if(group==='dirt'||group==='blocks'){
    for(let y=-1;y<=2;y++)for(let z=-3;z<=3;z++)for(let x=-3;x<=3;x++){
      const p={x:origin.x+x,y:origin.y+y,z:origin.z+z};
      add(p,nameAt(c,p));
    }
  }
  let approach;
  for(const {p,name,d} of [...candidates.values()].sort((a,b)=>a.d-b.d).slice(0,48)){
    if(!safeToHarvest(c,partner,p,name))continue;
    if(d<=4.15&&traceVisibility({origin:head(c.state.position),target:center(p),
      getBlock:q=>key(q)===key(p)?{name:'air',shapes:[]}:c.world.blockAt(q),maxDistance:4.3}).visible)
      return {skill:'dig',args:{...p,block:'minecraft:'+name,dropRequired:true}};
    if(!approach&&d>3.5)approach=p;
  }
  if(approach){
    const leg=nextLeg(c,approach,2);
    if(leg&&distance(leg.args,partner.position)<=9)return leg;
  }
  return null;
}
