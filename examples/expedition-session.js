import {setTimeout as delay} from 'node:timers/promises';

export function respawnLimit(args){
  const flags=args.filter(s=>s==='--recover-drops'||s.startsWith('--recover-drops='));
  if(!flags.length)return 0;
  if(flags.length===1&&flags[0]==='--recover-drops')return 5;
  const value=flags[0].split('=')[1];
  if(flags.length!==1||!/^--recover-drops=[1-9][0-9]*$/.test(flags[0])||!Number.isSafeInteger(Number(value)))
    throw new Error('Use --recover-drops once, optionally with a positive integer such as --recover-drops=3.');
  return Number(value);
}

// Respawning keeps the connection, the scenario and the original world.
// A disconnect ends this attempt. It never triggers a new login.
export async function runSession({client,expedition,signal,report,save,maxRespawns=0,wait=delay}){
  if(!Number.isSafeInteger(maxRespawns)||maxRespawns<0)throw new RangeError('Invalid respawn limit.');
  let urgent=false,lastSave=0;
  const death=()=>{report.deaths++;report.totalDeaths=report.deaths;};
  const finish=e=>{
    urgent=e.outcome==='cancelled'&&e.detail?.startsWith('Interruption:')||
      e.rule==='overmind:end-safety'&&e.outcome==='success';
  };
  Object.assign(report,{deaths:0,totalDeaths:0,respawns:0,maxRespawns});
  client.on('death',death);
  expedition.brain.on('action:finish',finish);
  try{
    while(!signal.aborted){
      // The death notification also aborts outstanding actions. OMConnect
      // creates a new action signal only after a real respawn request.
      if(client.state.status==='dead'){
        if(report.respawns>=maxRespawns)break;
        await save();
        await wait(1600,undefined,{signal});
        if(signal.aborted||client.state.status!=='dead')break;
        await client.respawn({signal});
        report.respawns++;
        await wait(750,undefined,{signal});
        continue;
      }
      if(client.connectionAbort.signal.aborted)break;
      if(client.state.status==='connecting'){
        try{
          await client.waitFor(()=>client.state.status!=='connecting',{
            event:'session',timeoutMs:30000,signal:AbortSignal.any([signal,client.connectionAbort.signal])
          });
        }catch(error){
          if(client.state.status!=='dead'||signal.aborted)throw error;
        }
        continue;
      }
      if(client.state.status!=='ready')break;
      urgent=false;
      await expedition.brain.tick();
      if(signal.aborted)break;
      if(Date.now()-lastSave>(urgent?6000:2000)){await save();lastSave=Date.now();}
      if(expedition.controller.snapshot().status==='completed'){
        report.goalAchieved=expedition.snapshot().progress.goalConfirmed;
        break;
      }
      await wait(urgent?0:100,undefined,{signal});
    }
  }finally{
    client.off('death',death);
    expedition.brain.off('action:finish',finish);
  }
}
