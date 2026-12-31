import {createNeuralNavigator} from '../src/neural-navigation.js';
import {createNeuralPlanner} from '../src/neural-planning.js';
import {pathToFileURL} from 'node:url';

// A reproducible forgetting and recovery exercise. No gameplay score is inferred.
export function benchmarkReplay(){
  const worldId='replay-probe',clock=()=>0;
  const nav=createNeuralNavigator({worldId,clock}),planner=createNeuralPlanner({worldId,clock});
  const easy={from:{x:1,y:70,z:1},to:{x:2,y:70,z:1},kind:'walk',dimension:'minecraft:overworld',health:20,food:20};
  const hard={...easy,to:{x:2,y:66,z:1},kind:'drop'};
  const before={dimension:easy.dimension,self:{health:20,food:20,freeInventorySlots:9,position:easy.from},inventory:{}};
  const craft={skill:'craft',args:{item:'minecraft:stick'}},dig={skill:'dig',args:{block:'minecraft:obsidian',...easy.to}};
  const train=(n,step,action,outcome)=>{
    for(let i=0;i<n;i++){
      nav.record({...step,outcome});
      planner.record({before,after:before,action,outcome,verified:true});
    }
  };
  const fixed=p=>Number(p.toFixed(5));
  const scores=()=>({
    drop:fixed(nav.assess(hard).failureProbability),walk:fixed(nav.assess(easy).failureProbability),
    dig:fixed(planner.assess(before,dig).failureProbability),craft:fixed(planner.assess(before,craft).failureProbability)
  });
  train(24,hard,dig,'failure');
  train(96,easy,craft,'success');
  const learned=scores();
  train(512,easy,craft,'success');
  const retained=scores();
  train(64,hard,dig,'success');
  return {learned,retained,recovered:scores(),updates:[nav.snapshot().updates,planner.snapshot().updates]};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)console.log(JSON.stringify(benchmarkReplay(),null,2));
