import test from 'node:test';
import assert from 'node:assert/strict';
import minecraftData from 'minecraft-data';
import { buildPlannerContext, createSymbolicPlanner, repairPlan, validatePlan, createCognitiveEngine,
  createSurvivalReactor, catalogFromMinecraftData, createCore } from '../overmindmc.js';
import { GoalBrain } from '../src/brain.js';
import { verifyMinecraftAction } from '../src/action-verification.js';

const op = (id, effects, cost=1, requires) => ({id, effects, cost, action:{skill:'work'}, ...(requires?{requires}:{})});
const context = (observation, operators, desired={fact:'/done',eq:true}) =>
  buildPlannerContext({observation, operators, goal:{id:'finish',desired},skills:['work']});
const signal = new AbortController().signal;
const solve = async (c, options) => {
  const planner = createSymbolicPlanner(options);
  const plan = await planner.plan(c,{signal});
  validatePlan(plan,c);
  return plan.steps;
};
test('implicit consumption retains the producers of every missing crafting ingredient', async()=>{
  const c=context({inventory:{log:0,planks:0},done:false},[
    op('log',[{fact:'/inventory/log',add:1}]),
    op('saw',[{fact:'/inventory/log',add:-1},{fact:'/inventory/planks',add:4}]),
    op('table',[{fact:'/inventory/planks',add:-4},{fact:'/done',set:true}])
  ]);
  assert.deepEqual(await solve(c),['log','saw','table']);
});
test('a cycle cannot consume the last search slot needed to finish',async()=>{
  const c=context({phase:0,done:false},[
    op('advance',[{fact:'/phase',set:1}]),op('reset',[{fact:'/phase',set:0}]),
    op('finish',[{fact:'/done',set:true}],1,{fact:'/phase',eq:1})
  ]);
  assert.deepEqual(await solve(c,{maxNodes:3}),['advance','finish']);
});
test('a more expensive shallow state remains viable when a cheaper path exhausts the depth budget',async()=>{
  const c=context({phase:0,done:false},[
    op('slow',[{fact:'/phase',set:1}]),op('next',[{fact:'/phase',set:2}],1,{fact:'/phase',eq:1}),
    op('direct',[{fact:'/phase',set:2}],5),op('finish',[{fact:'/done',set:true}],1,{fact:'/phase',eq:2})
  ]);
  assert.deepEqual(await solve(c,{maxDepth:2}),['direct','finish']);
});
test('repair compares connector plus suffix cost even when the entire cached plan remains feasible',async()=>{
  const c=context({ready:false,done:false},[
    op('far',[{fact:'/ready',set:true}],10),op('near',[{fact:'/ready',set:true}]),
    op('finish',[{fact:'/done',set:true}],1,{fact:'/ready',eq:true})
  ]);
  const previous=['far','finish'];
  assert.deepEqual((await repairPlan(c,previous,{maxNodes:1})).steps,previous);
  assert.deepEqual((await repairPlan(c,previous,{maxNodes:2})).steps,['near','finish']);
});
test('negation cannot promote missing evidence to success, while known alternatives still suffice',()=>{
  const desired = {any:[{not:{fact:'/blocked',eq:true}}, {fact:'/done',eq:true}]};
  const brain = new GoalBrain([{id:'goal',desired,maxActions:4}],{operators:[op('done',[{fact:'/done',set:true}])]},()=>0);
  assert.equal(brain.candidates({done:false},0).length,1);
  assert.equal(brain.candidates({done:true},0).length,0);
  assert.equal(brain.candidates({blocked:false,done:false},0).length,0);
  assert.equal(brain.candidates({},0).length,1);
});
const candidate = x=>({id:'mine',priority:10,kind:'reactor',action:{skill:'dig',args:{x}}});
test('one confirmed failure changes the next choice only in matching context, then expires',()=>{
  let now=100;
  const engine=createCognitiveEngine({worldId:'test',clock:()=>now});
  const a=candidate(1), b=candidate(2), before={inventory:{wood:1}};
  engine.record({candidate:a,before,outcome:'failure',failureCode:'OCCUPIED'});
  assert.equal(engine.rank(before,[a,b])[0],a);
  engine.record({candidate:a,before,outcome:'failure'});
  assert.equal(engine.rank(before,[a,b])[0],b);
  assert.equal(engine.rank({inventory:{wood:2}},[a,b])[0],a);
  now+=30001;
  assert.equal(engine.rank(before,[a,b])[0],a);
});
test('commitment tracks the selected action and unverified successes cannot teach a preference',()=>{
  const engine=createCognitiveEngine({worldId:'test'}), a=candidate(1), b=candidate(2);
  engine.commit(a,{});engine.rank({},[a,b]);
  assert.deepEqual(engine.snapshot().ranking.map(x=>x.retained),[true,false]);
  assert.equal(engine.record({candidate:a,before:{},outcome:'success',verified:false}),false);
  assert.equal(engine.snapshot().records,0);
});
const registry=minecraftData('1.21.1'),catalog=catalogFromMinecraftData(registry);
const position={x:0,y:64,z:0};
const oak={x:2,y:64,z:0},birch={x:1,y:64,z:3};
const observation=(logs=[oak,birch])=>({dimension:'minecraft:overworld',self:{position,health:20,food:20,freeInventorySlots:36},
  inventory:{},world:{sampledBlocks:logs.map(p=>({name:p===oak?'minecraft:oak_log':'minecraft:birch_log',position:p}))},drops:[]});
function forest({unsafe=false,policy}={}){
  const blocks=new Map([['2,64,0','oak_log'],['1,64,3','birch_log']]);
  if(unsafe)blocks.set('3,64,0','lava');
  const client={registry,planningPolicy:policy,world:{blockAt:p=>({...registry.blocksByName[blocks.get([p.x,p.y,p.z].join(','))??'air'],position:p})}};
  const reactor=createSurvivalReactor({client,catalog,targets:{'#logs':1},exploration:false,clock:()=>1000});
  return {blocks,reactor};
}
test('a safe alternative species wins over the nearest hazardous trunk',()=>{
  const {reactor}=forest({unsafe:true});
  assert.equal(reactor.react(observation()).action?.args.block,'minecraft:birch_log');
});
test('a broken optional model cannot prevent deterministic resource selection',()=>{
  const {reactor}=forest({policy:{assess(){throw Error('offline');}}});
  assert.equal(reactor.react(observation()).action?.args.block,'minecraft:oak_log');
});
test('a newly cleared approach unlocks an unreachable block without moving the player',()=>{
  const {reactor,blocks}=forest();
  blocks.set('2,64,1','stone');
  const o=observation([oak]);
  const first=reactor.react(o).action;
  assert.equal(first.skill,'dig');
  reactor.recordResult({outcome:'failure',failure:{code:'NO_PATH'}},first);
  assert.equal(reactor.react(o).action,null);
  blocks.delete('2,64,1');
  assert.equal(reactor.react(o).action?.skill,'dig');
});
test('dimension changes clear local retry history at matching coordinates',()=>{
  const {reactor}=forest(), o=observation([oak]);
  const action=reactor.react(o).action;
  reactor.recordResult({outcome:'failure',failure:{code:'NO_PATH'}},action);
  assert.equal(reactor.react({...o,dimension:'minecraft:the_nether'}).action?.skill,'dig');
});
test('temporary occupancy does not turn a path message into a permanent blacklist',()=>{
  let now=1000;
  const r=createSurvivalReactor({catalog,targets:{'minecraft:oak_log':1},clock:()=>now,exploration:false});
  const o=observation([oak]);
  const first=r.react(o).action;
  r.recordResult({outcome:'failure',detail:'Path occupied',failure:{code:'OCCUPIED'}},first);
  assert.equal(r.react(o).action,null);
  now+=310;
  assert.deepEqual(r.react(o).action,first);
});
test('an unsourced target can yield to another independent objective without claiming completion',()=>{
  const r=createSurvivalReactor({catalog,targets:{'minecraft:feather':1,'minecraft:oak_log':1},exploration:false});
  assert.equal(r.react(observation([oak])).action?.args.block,'minecraft:oak_log');
  assert.equal(r.snapshot().deferred[0].item,'minecraft:feather');
  assert.equal(r.snapshot().remaining['minecraft:feather'],1);
});
test('a partial batch is not evidence that the full output was produced',()=>{
  const before={inventory:{'minecraft:oak_planks':0}},after={inventory:{'minecraft:oak_planks':4}};
  const check=count=>verifyMinecraftAction({}, {skill:'craft',args:{item:'oak_planks',count}}, {before,after});
  assert.equal(check(4).status,'confirmed');
  assert.equal(check(8).status,'unconfirmed');
});
test('placement checks live block properties, including wrong orientation',()=>{
  const client={world:{blockAt:()=>({name:'oak_stairs',getProperties:()=>({facing:'east'})})}};
  const check=facing=>verifyMinecraftAction(client,{skill:'place',args:{...oak,block:'oak_stairs',properties:{facing}}},{before:{},after:{}});
  assert.equal(check('west').status,'unconfirmed');assert.equal(check('east').status,'confirmed');
});
test('a matching expected fact cannot override explicit contradictory world evidence',async()=>{
  const adapter={describe:()=>({protocolVersion:1,skills:['work']}),observe:async()=>({ready:true}),execute:async()=>({ok:true}),
    verifyAction:async()=>({status:'unconfirmed',reason:'Output missing.'})};
  const reactor={id:'worker',apiVersion:1,react:()=>({priority:5,action:{skill:'work',args:{}},reason:'test',expected:{fact:'/ready',eq:true}})};
  const core=createCore({adapter,config:{schemaVersion:4,name:'Adaptive',worldId:'test',rules:[]},reactors:[reactor]});
  await core.tick();
  assert.equal(core.snapshot().lastResult.failure?.code,'EFFECT_UNCONFIRMED');
});
