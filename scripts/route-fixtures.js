// Run at two revisions with the same fixtures to compare search work.
// Wall time is excluded so that the result is portable across machines.
import {planRoute} from '../packages/omconnect/src/navigation.js';
const stone={name:'stone',boundingBox:'block',shapes:[[0,0,0,1,1,1]],hardness:1.5};
const air={name:'air',boundingBox:'empty',shapes:[]};
const flat=p=>p.y<1?stone:air;
const tasks=[
  ['oblique', {x:88,y:1,z:41},flat,{}],
  ['short-budget', {x:88,y:1,z:41},flat,{maxNodes:140}],
  ['forest', {x:48,y:1,z:11},p=>p.y<1||p.y<4&&p.x>0&&p.x<48&&p.x%5===0&&Math.abs(p.z)%5!==2?stone:air,{}],
  ['hills', {x:64,y:9,z:21},p=>p.y<1+Math.floor(Math.max(0,Math.min(64,p.x))/8)?stone:air,{}],
  ['climb', {x:4,y:5,z:0},p=>p.y<1+Math.floor(Math.max(0,Math.min(4,p.x)))?stone:air,{}],
  ['tunnel', {x:8,y:1,z:0},p=>p.x>=1&&p.x<=6?stone:flat(p),{canDig:()=>true,maxNodes:1400,adaptive:true}],
  ['dogleg',{x:28,y:1,z:0},p=>p.y<1||p.y<4&&((p.x===14&&Math.abs(p.z)<10)||Math.abs(p.z)===10&&p.x<=14&&p.x>0)?stone:air,{}],
  ['new-chunk',{x:120,y:1,z:29},p=>p.x<=40&&Math.abs(p.z)<16?flat(p):null,{allowPartial:true,maxNodes:800}]
];

for(const [name,goal,getBlock,rest] of tasks){
  let reads=0;
  const route=planRoute({start:{x:0,y:1,z:0},goal,getBlock:p=>{
    reads++;
    return getBlock(p);
  },...rest});
  const steps={};
  for(const step of route.steps??[])steps[step.kind]=(steps[step.kind]??0)+1;
  console.log(JSON.stringify({name,status:route.status,visited:route.visited,reads,
    cost:route.cost==null?null:Number(route.cost.toFixed(3)),partial:!!route.partial,
    fallback:!!route.budgetFallback,steps}));
}
