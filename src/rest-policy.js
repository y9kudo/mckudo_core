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
  let nextAttempt=0;
  const r={id:'overmind:night',apiVersion:1,react(o){
    if(o.dimension!=='minecraft:overworld'||!sleepTime(o.time?.timeOfDay))return {action:null,reason:"Sleep is not required right now."};
    if(o.self.sleeping)return {priority:980,action:{skill:'wait',args:{durationMs:1000}},reason:"Waiting for the awakening."};
    if(clock()<nextAttempt)return {action:null,reason:"After a failed sleep attempt to continue working."};
    const bed=nearestBed(o);
    if(bed)return {priority:50,action:{skill:'sleep',args:{...bed.position,maxWaitMs:10000}},reason:"Try sleeping in an accessible bed."};
    const inventory=o.inventory||{},hasBed=Object.entries(inventory).some(([n,c])=>c>0&&n.endsWith('_bed')),hasWool=Object.entries(inventory).some(([n,c])=>c>=3&&n.endsWith('_wool'));
    if(hasBed||hasWool)return {priority:50,action:{skill:'prepareBed',args:{localOnly:true}},reason:"Prepare your bed for the night."};
    return {action:null,reason:"No bed and enough wool; continue to work."};
  },attach(core){let skill;const start=e=>{if(e.id===r.id)skill=e.action.skill;};const finish=e=>{if(e.rule===r.id&&(e.outcome!=='success'||skill==='sleep'))nextAttempt=clock()+retryMs;};core.on('action:start',start);core.on('action:finish',finish);return()=>{core.off('action:start',start);core.off('action:finish',finish);};}};return r;
}
