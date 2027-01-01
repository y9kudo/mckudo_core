import {sleepTime} from '../packages/omconnect/src/rest.js';

export function nearestBed(o){
  const p=o.self?.position;
  if(!p)return null;
  const d=q=>Math.hypot(q.x-p.x,q.y-p.y,q.z-p.z);
  return (o.world?.sampledBlocks??[]).filter(b=>b.name.endsWith('_bed')&&b.position&&!b.properties?.occupied&&d(b.position)<=10)
    .sort((a,b)=>d(a.position)-d(b.position))[0]??null;
}
/** A failed night attempt yields to normal work; it never traps the planner in retries. */
export function createNightReactor({retryMs=60000,clock=Date.now}={}){
  if(!Number.isInteger(retryMs)||retryMs<1000||retryMs>600000)throw new Error('night.retryMs: 1000–600000.');
  let nextAttempt=0,position=null,failedSite=null;
  const r={id:'overmind:night',apiVersion:1,react(o){
    if(o.dimension!=='minecraft:overworld'||!sleepTime(o.time?.timeOfDay))return {action:null,reason:"Sleep is not required right now."};
    if(o.self.sleeping)return {priority:980,action:{skill:'wait',args:{durationMs:1000}},reason:"Waiting for the awakening."};
    position=o.self?.position?{...o.self.position}:null;
    const inventory=o.inventory||{},hasBed=Object.entries(inventory).some(([n,c])=>c>0&&n.endsWith('_bed'));
    // A failed placement on a staircase may already have produced a bed.
    // Retry only when its three-block search area is on fresh ground.
    const moved=hasBed&&failedSite&&position&&Math.hypot(position.x-failedSite.x,position.z-failedSite.z)>6;
    if(clock()<nextAttempt&&!moved)return {action:null,reason:"Continue working until another sleep attempt is possible."};
    const bed=nearestBed(o);
    if(bed)return {priority:50,action:{skill:'sleep',args:{...bed.position,maxWaitMs:10000}},reason:"Try sleeping in an accessible bed."};
    const hasWool=Object.entries(inventory).some(([n,c])=>c>=3&&n.endsWith('_wool'));
    if(hasBed||hasWool)return {priority:50,action:{skill:'prepareBed',args:{localOnly:true}},reason:"Prepare your bed for the night."};
    return {action:null,reason:"Keep working until a bed or enough wool is available."};
  },attach(core){
    let skill,site;
    const start=e=>{if(e.id===r.id){skill=e.action.skill;site=position;}};
    const finish=e=>{
      if(e.rule!==r.id)return;
      failedSite=skill==='prepareBed'&&e.outcome==='failure'?site:null;
      nextAttempt=e.outcome==='success'&&skill==='prepareBed'?0:clock()+retryMs;
    };
    core.on('action:start',start);core.on('action:finish',finish);
    return()=>{core.off('action:start',start);core.off('action:finish',finish);};
  }};
  return r;
}
