import {mkdir,writeFile,rename} from 'node:fs/promises';
import {dirname} from 'node:path';
import {respawnLimit,runSession} from './expedition-session.js';
import {createOMConnect} from '../omconnect/index.js';
import {OVERMIND,createEndExpedition,fullExpeditionScenario,activePortalExpeditionScenario} from '../overmindmc.js';
const portalSurvey=process.argv.includes('--active-portal');
const localWorld=process.argv.includes('--local-world');
const visitNether=process.argv.includes('--visit-nether');
const coolLava=process.argv.includes('--cool-lava');
const recoverSmelting=process.argv.includes('--recover-smelting');
const team=process.argv.slice(2).filter(arg=>arg==='--coop'||arg.startsWith('--coop='));
const follow=process.argv.includes('--follow');
if(team.length>1||team.length&&!/^--coop=[A-Za-z0-9_]{1,16}$/.test(team[0])||follow&&!team.length)
  throw new Error('Use --coop=PlayerName once and optionally add --follow to start together.');
const companion=team.length?{player:team[0].slice(7),start:follow?'follow':'solo'}:false;
const maxRespawns=respawnLimit(process.argv.slice(2)),recoverDrops=maxRespawns>0;
if(visitNether&&!portalSurvey)throw new Error('Use --visit-nether with --active-portal. The standard expedition already visits the Nether.');
const scenario=portalSurvey?activePortalExpeditionScenario({visitNether}):fullExpeditionScenario({returnHome:true});
if(process.argv.includes('--check'))console.log(JSON.stringify({name:scenario.name,stages:scenario.steps.map(s=>s.id),companion,coolLava,recoverSmelting,recoverDrops,maxRespawns},null,2));
else{
  const player=process.env.MC_NAME||'ArthasAgent',worldId=process.env.MC_WORLD_ID||'my-survival-world';
  const file=process.env.MC_REPORT||'data/expedition/report.json',stop=new AbortController();
  const host=process.env.MC_HOST||'127.0.0.1';
  if(localWorld&&!['localhost','127.0.0.1','::1'].includes(host))throw new Error('Use --local-world only with your own loopback server.');
  const client=createOMConnect({username:player,host,port:Number(process.env.MC_PORT||25565),version:process.env.MC_VERSION||'1.21.1',auth:'offline',
    ...(localWorld?{finishBasicPickaxes:true,protection:companion?{structureRadius:2,structures:true}:{structureRadius:0,structures:false}}:{})});
  let expedition,activeAction=null,totalActions=0;const actions=[];
  const report={version:OVERMIND.version,player,worldId,status:'running',startedAt:new Date().toISOString(),goalStages:scenario.steps.map(({id,type})=>({id,type}))};
  for(const s of ['SIGINT','SIGTERM'])process.once(s,()=>{stop.abort();client.pending?.abort.abort();});
  await mkdir(dirname(file),{recursive:true});
  const save=async()=>{
    Object.assign(report,{heartbeatAt:new Date().toISOString(),final:client.snapshot(),endgame:client.endgame,
      expedition:expedition?.snapshot(),deathMemory:expedition?.deathMemory(),activeAction,totalActions,actions:actions.slice(-25)});
    await writeFile(file+'.tmp',JSON.stringify(report));
    await rename(file+'.tmp',file);
  };
  try{
    await client.connect();await client.waitFor(()=>client.recipeBook.received,{event:'recipes',timeoutMs:10000});
    if(!['survival',0].includes(client.state.gameMode)||client.state.dimension!=='minecraft:overworld'||Object.keys(client.inventory.snapshot()).length||Object.values(client.inventory.equipment()).some(Boolean))throw new Error('Use a new Survival player with empty inventory and equipment in the Overworld.');
    report.initial=client.snapshot();
    report.originFromZero=true;
    report.full=!portalSurvey||visitNether;
    report.profile=portalSurvey?'active-portal':'standard';
    Object.assign(report,{localWorld,coolLava,recoverSmelting,recoverDrops,companion});
    expedition=createEndExpedition({client,worldId,scenario,companion,portalSurvey,manageSpoil:localWorld,coolLava,recoverSmelting,recoverDrops,
      villageSupplies:localWorld||portalSurvey});
    expedition.brain.on('action:start',e=>{activeAction=e.action;});
    expedition.brain.on('action:finish',e=>{totalActions++;actions.push(e);if(actions.length>25)actions.shift();activeAction=null;console.log(e.skill,e.outcome,e.detail);});
    await runSession({client,expedition,report,signal:stop.signal,maxRespawns,save});
    report.status=report.goalAchieved?'passed':stop.signal.aborted?'stopped':'incomplete';
    if (!report.goalAchieved) report.reason=client.state.health===0?'Player died.':client.connectionAbort.signal.reason?.message ?? expedition.controller.snapshot().reason;
  }catch(error){report.status=stop.signal.aborted?'stopped':'failed';report.reason=error.message;}
  finally{
    try {
      await expedition?.brain.stop();
      report.finishedAt=new Date().toISOString();
      await save();
    } finally { await client.close(); }
    console.log(report.status);
    if (report.status !== 'passed') process.exitCode = 1;
  }
}
