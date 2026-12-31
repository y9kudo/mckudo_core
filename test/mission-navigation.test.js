import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
import { defineMission, validateScenario, createScenario, catalogFromMinecraftData, planRoute } from '../overmindmc.js';
import { OMConnect } from '../omconnect/index.js';
import { createNavigationGoal } from '../src/navigation-goal.js';

const air={name:'air',boundingBox:'empty',shapes:[]}, stone={name:'stone',boundingBox:'block',shapes:[[0,0,0,1,1,1]]};
function fixture(terrain,items=[]) {
  const client=new OMConnect();
  const catalog=catalogFromMinecraftData(client.registry);
  client.world={blockAt:terrain,revision:0};client.inventory.items=()=>items;
  Object.assign(client.state,{position:{x:.5,y:101,z:.5},status:'ready',health:20,onGround:true,dimension:'minecraft:overworld'});
  const observation=()=>({self:{...client.state},dimension:client.state.dimension,inventory:Object.fromEntries(items.filter(i=>i.count).map(i=>['minecraft:'+i.name,i.count]))});
  return {client,catalog,observation};
}
async function planned(controller){for(let i=0;i<100&&controller.snapshot().planning;i++)await tick();assert.equal(controller.snapshot().planning,false);}

test('a mission recenters an overhanging grounded player before asynchronous planning',()=>{
  const f=fixture(p=>p.x<0&&p.y===100?stone:air);
  f.client.state.position.x=.05;
  const goal=createNavigationGoal({...f,position:{x:-5,y:101,z:0},bridge:false,excavate:true});
  const action=goal.react(f.observation()).action;
  assert.deepEqual(action,{skill:'navigate',args:{x:-1,y:101,z:0,range:0,bridge:false,excavate:false,maxDrop:1,sprintJump:false}});
  f.client.state.onGround=false;
  assert.equal(goal.react(f.observation()).action,null);
});

test('an occupied soul sand cell is the air coordinate above the recessed collision surface',()=>{
  const f=fixture(p=>p.y===100?{...stone,name:'soul_sand',shapes:[[0,0,0,1,.875,1]]}:air);
  f.client.state.position.y=100.875;
  const goal=createNavigationGoal({...f,position:{x:0,y:101,z:0},range:0,bridge:false});
  assert.equal(goal.react(f.observation()),null);
});

test('a planning timeout permits one verified ascent only when excavation is allowed and the client remains live',async()=>{
  for(const [excavate,disconnected,expected] of [[true,false,'navigate'],[false,false,undefined],[true,true,undefined]]){
    const f=fixture(p=>p.y<=100||p.x===1&&p.z===0&&p.y===101?stone:air);
    const planner=async()=>{throw new DOMException('Time limit','TimeoutError');};
    const goal=createNavigationGoal({...f,position:{x:4,y:106,z:0},bridge:false,excavate,planner});
    goal.react(f.observation());
    await planned(goal);
    if(disconnected)f.client.connectionAbort.abort();
    const step=goal.react(f.observation());
    assert.equal(step.action?.skill,expected);
    if(expected)assert.equal(step.action.args.y,102);
  }
});

test('after a blocked ascent search a safe lateral move can be reversed if the exit closes',async()=>{
  const wall={...stone,name:'bedrock',diggable:false};
  const open=new Set(['0,101,0','0,102,0','1,101,0','1,102,0','1,103,0','2,102,0','2,103,0']);
  const f=fixture(p=>open.has([p.x,p.y,p.z].join(','))?air:wall);
  const controller=createNavigationGoal({...f,position:{x:4,y:110,z:0},bridge:false,excavate:true,
    planner:async()=>({status:'blocked',reason:'No complete route.'})});
  controller.react(f.observation());
  await planned(controller);
  const lateral=controller.react(f.observation()).action;
  assert.equal(lateral.skill,'navigate');
  assert.deepEqual(lateral.args,{x:1,y:101,z:0,range:0,bridge:false,maxDrop:1});
  f.client.state.position={x:1.5,y:101,z:.5};
  controller.recordResult({outcome:'success'},lateral);
  open.delete('1,103,0');
  f.client.world.revision++;
  const retreat=controller.react(f.observation()).action;
  assert.equal(retreat.skill,'navigate');
  assert.deepEqual(retreat.args,{x:0,y:101,z:0,range:0,bridge:false,excavate:false,maxDrop:1});
  f.client.state.position={x:.5,y:101,z:.5};
  controller.recordResult({outcome:'success'},retreat);
  controller.react(f.observation());
  await planned(controller);
  assert.equal(controller.react(f.observation()).action,null);
  await f.client.close();
});

test('friendly missions compile class goals, recipe goals and explicit navigation with strict errors',()=>{
  const input=[{get:'#logs',count:8},{craft:'stone_pickaxe'},{go:{x:20,y:64,z:-5},bridge:true}];
  const mission=defineMission(input);
  assert.deepEqual(mission.steps[0].targets,{'#logs':8});
  assert.deepEqual(mission.steps[1].targets,{'minecraft:stone_pickaxe':1});
  assert.deepEqual(mission.steps[2],{id:'step_3',type:'navigate',position:{x:20,y:64,z:-5},bridge:true});
  input[0].count=99;assert.equal(mission.steps[0].targets['#logs'],8);
  for(const bad of [[{get:'logs',craft:'axe'}],[{get:'oak_log',cout:8}],[{craft:'#logs'}],[{go:{x:1.5,y:64,z:0}}],[{go:{x:1,y:64,z:0},bridge:'yes'}],[{get:'#logs',count:0}]])assert.throws(()=>defineMission(bad));
  assert.throws(()=>validateScenario({...mission,steps:[{...mission.steps[2],position:{x:0,z:0}}]}),/coordinates/);
});

test('mission counts default only when absent and Nether aliases never overwrite a target', () => {
  for (const kind of ['get', 'craft']) {
    assert.equal(defineMission([{ [kind]: 'furnace' }]).steps[0].targets['minecraft:furnace'], 1);
    assert.throws(() => defineMission([{ [kind]: 'furnace', count: null }]), /count/);
  }
  assert.throws(() => defineMission([{ nether: { quartz: 3, 'minecraft:quartz': 1 } }]), /duplicate.*quartz/i);
  assert.deepEqual(defineMission([{ nether: { quartz: 3, 'other:quartz': 1 } }]).steps[0].targets,
    { 'minecraft:quartz': 3, 'other:quartz': 1 });
});

test('segmented A* reaches an observed frontier without inventing unloaded support',()=>{
  const getBlock=p=>p.x>8?null:p.y===100?stone:air;
  const options={start:{x:0,y:101,z:0},goal:{x:100,y:101,z:0},getBlock,maxDistance:12,maxNodes:512};
  assert.equal(planRoute(options).status,'blocked');
  const segment=planRoute({...options,allowPartial:true});
  assert.equal(segment.status,'planned');assert.equal(segment.partial,true);assert.ok(segment.target.x>=2&&segment.target.x<=8);
  assert.ok(segment.steps.every(s=>s.position.x<=8));assert.ok(segment.unknown.length);
  assert.equal(planRoute({...options,goal:{x:2,y:101,z:0},allowPartial:true}).partial,false);
});

test('navigation prepares interchangeable bridge material through the core resource planner',async()=>{
  const terrain=p=>p.z!==0?stone:p.y===100&&(p.x<=0||p.x>=3)?stone:air;
  const items=[{name:'oak_planks',count:1}],f=fixture(terrain,items), requests=[], results=[];
  const controller=createNavigationGoal({...f,position:{x:3,y:101,z:0},range:0,resourceFactory:targets=>{
    requests.push(targets);return {react:()=>({action:{skill:'gather',args:{block:'minecraft:stone'}},reason:'Stone prerequisite.'}),recordResult:(e,a)=>results.push([e,a])};
  }});
  assert.equal(controller.react(f.observation()).action,null);await planned(controller);
  const prerequisite=controller.react(f.observation());assert.equal(prerequisite.action.skill,'gather');assert.deepEqual(requests,[{'#stone':1}]);
  controller.recordResult({outcome:'success'},prerequisite.action);assert.equal(results.length,1);
  items.push({name:'cobblestone',count:1});controller.react(f.observation());await planned(controller);
  const move=controller.react(f.observation());assert.equal(move.action.skill,'navigate');assert.equal(move.action.args.bridge,true);
  controller.recordResult({outcome:'success'},move.action);
  assert.notEqual(controller.react(f.observation()),null,'a successful executor report cannot complete a coordinate goal');
  f.client.state.position={x:3.5,y:101,z:.5};assert.equal(controller.react(f.observation()),null);
  await planned(controller);
});

test('failed waypoint is temporarily avoided and resources/position changes invalidate plans',async()=>{
  const f=fixture(p=>p.y===100?stone:air),seen=[],planner=async options=>{
    seen.push(options.occupied({x:4,y:101,z:0}));
    return {status:'planned',target:{x:seen.length===1?4:3,y:101,z:0},steps:[],visited:1,unknown:[],bridgeUsed:0,partial:true};
  };
  const controller=createNavigationGoal({...f,position:{x:10,y:101,z:0},planner});
  controller.react(f.observation());await planned(controller);const action=controller.react(f.observation()).action;
  controller.recordResult({outcome:'failure'},action);controller.react(f.observation());await planned(controller);
  assert.deepEqual(seen,[false,true]);assert.equal(controller.react(f.observation()).action.args.x,3);
  assert.equal(controller.snapshot().avoided,1);
  f.client.state.dimension='minecraft:the_nether';assert.match(controller.react(f.observation()).reason,/Measurement/);
});

test('a plan calculated at an old position is discarded and a scenario records observed arrival',async()=>{
  const f=fixture(p=>p.y===100?stone:air);let release,calls=0;
  const planner=options=>{calls++;return new Promise(resolve=>{release=()=>resolve({status:'planned',target:{x:4,y:101,z:0},steps:[],visited:1,unknown:[],bridgeUsed:0});});};
  const controller=createNavigationGoal({...f,position:{x:4,y:101,z:0},range:0,planner});
  controller.react(f.observation());await tick();f.client.state.position.x=2.5;release();await planned(controller);
  assert.equal(controller.react(f.observation()).action,null);await tick();assert.equal(calls,2);release();await planned(controller);
  const scenario=createScenario({scenario:defineMission([{go:{x:4,y:101,z:0},range:0}]),catalog:f.catalog,navigationFactory:()=>controller});
  assert.equal(scenario.reactor.react(f.observation()).action.skill,'navigate');assert.equal(scenario.snapshot().status,'running');
  f.client.state.position.x=4.5;scenario.reactor.react(f.observation());assert.equal(scenario.snapshot().status,'completed');
});
test('a blocked search is cached across time and reopened by terrain, inventory, health or player changes',async()=>{
  const f=fixture(p=>p.y===100?stone:air);let calls=0,now=1000;
  const controller=createNavigationGoal({...f,position:{x:10,y:101,z:0},clock:()=>now,planner:async()=>{calls++;return {status:'blocked',reason:'No safe route.',steps:[],visited:1,unknown:[]};}});
  controller.react(f.observation());await planned(controller);assert.equal(calls,1);
  now+=100000;for(let n=0;n<10;n++)controller.react(f.observation());await tick();assert.equal(calls,1);
  f.client.inventory.revision=(f.client.inventory.revision||0)+1;controller.react(f.observation());await planned(controller);assert.equal(calls,2);
  f.client.state.health=10;controller.react(f.observation());await planned(controller);assert.equal(calls,3);
  f.client.entities.set(9,{id:9,kind:'player',position:{x:2,y:101,z:0}});controller.react(f.observation());await planned(controller);assert.equal(calls,4);
  f.client.world.revision++;controller.react(f.observation());await planned(controller);assert.equal(calls,5);
});

test('repeated execution failure blocks one unchanged goal context until explicitly reset',async()=>{
  const f=fixture(p=>p.y===100?stone:air);let now=1000;
  const controller=createNavigationGoal({...f,position:{x:4,y:101,z:0},clock:()=>now,planner:async()=>({status:'planned',target:{x:4,y:101,z:0},steps:[],visited:1,unknown:[],bridgeUsed:0})});
  for(let n=0;n<4;n++){
    controller.react(f.observation());await planned(controller);const action=controller.react(f.observation()).action;assert.equal(action.skill,'navigate');
    controller.recordResult({outcome:'failure',failure:{code:'STEP_STALLED'}},action);now+=11000;
  }
  assert.equal(controller.react(f.observation()).action,null);assert.match(controller.snapshot().reason,/retry budget/);assert.equal(controller.snapshot().status,'blocked');
  f.client.world.revision++;controller.react(f.observation());await planned(controller);assert.equal(controller.react(f.observation()).action.skill,'navigate','relevant changed terrain reopens the retry budget');
  controller.resetRecovery();controller.react(f.observation());await planned(controller);assert.equal(controller.react(f.observation()).action.skill,'navigate');
});
