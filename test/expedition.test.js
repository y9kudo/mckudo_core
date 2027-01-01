import test from 'node:test';
import assert from 'node:assert/strict';
import {createScenario,createCatalog,endExpeditionScenario,validateScenario,createEndExpedition,createGroundShelterBlueprint,findGroundShelterSite,planConstruction,blockKey,billOfMaterials} from '../overmindmc.js';
import {createOMConnect} from '../omconnect/index.js';

test('End expedition is a reusable native objective and only finishes on observed End travel',()=>{
  const definition=validateScenario(endExpeditionScenario());assert.equal(definition.steps.at(-1).dimension,'minecraft:the_end');
  assert.equal(definition.steps[0].targets['minecraft:stone_sword'],1);
  assert.ok(definition.steps.findIndex(s=>s.id==='first-shelter')<definition.steps.findIndex(s=>s.id==='early-shield'));
  assert.ok(definition.steps.findIndex(s=>s.id==='early-shield')<definition.steps.findIndex(s=>s.id==='iron-equipment'));
  const scenario={schemaVersion:1,name:'Gate',steps:[{id:'entry',type:'travel',dimension:'minecraft:the_end'}]};
  const c=createScenario({scenario,catalog:createCatalog({version:'test',items:[],blocks:[]})});
  const o={dimension:'minecraft:overworld',inventory:{},world:{sampledBlocks:[{name:'minecraft:end_portal',position:{x:0,y:0,z:0}}]}};
  assert.equal(c.reactor.react(o).action.skill,'enterPortal');assert.equal(c.snapshot().status,'running');
  c.reactor.react({...o,dimension:'minecraft:the_end'});assert.equal(c.snapshot().status,'completed');
});
test('shelter stage chooses observed natural ground, gathers materials and places a roofed home',()=>{
  const air={name:'air',boundingBox:'empty',shapes:[]},stone={name:'stone',boundingBox:'block',shapes:[[0,0,0,1,1,1]]};
  const placed=new Map(),blockAt=p=>placed.get(blockKey(p))|| (p.y<64?stone:air);
  const site=findGroundShelterSite({near:{x:0,y:64,z:0},getBlock:blockAt,radius:2});assert.ok(site);
  const blueprint=createGroundShelterBlueprint({origin:site});assert.equal(blueprint.dependent.length,1);
  const blocks=Object.fromEntries([...blueprint.cells,...blueprint.air,...blueprint.dependent].map(p=>[blockKey(p),'minecraft:air']));
  assert.equal(planConstruction(blueprint,{blocks,inventory:billOfMaterials(blueprint)}).status,'ready');
  const scenario={schemaVersion:1,name:'Home',steps:[{id:'home',type:'shelter'}]};
  const c=createScenario({scenario,catalog:createCatalog({version:'test',items:[],blocks:[]}),getBlock:blockAt,
    resourceFactory:()=>({react:()=>({action:{skill:'gather',args:{classes:['#logs']}}})})});
  const o={dimension:'minecraft:overworld',self:{position:{x:0,y:64,z:0}},inventory:{},world:{sampledBlocks:[]}};
  assert.equal(c.reactor.react(o).action.skill,'gather');
  o.inventory={'minecraft:oak_planks':128,'minecraft:oak_door':1};assert.equal(c.reactor.react(o).action.skill,'place');
  for(const cell of [...blueprint.cells,...blueprint.dependent])placed.set(blockKey(cell),{name:cell.block.slice(10),boundingBox:'block',shapes:[[0,0,0,1,1,1]]});
  assert.equal(c.reactor.react(o).action,null);assert.equal(c.snapshot().status,'completed');
});
test('scenario uses equipped inventory and forwards failures to its resource policy',()=>{
  let received;
  const c=createScenario({scenario:{schemaVersion:1,name:'Equipment',steps:[{id:'armor',type:'resources',targets:{'minecraft:iron_chestplate':1}}]},catalog:createCatalog({version:'test',items:[],blocks:[]}),resourceFactory:()=>({react:()=>({action:{skill:'craft',args:{item:'iron_chestplate'}}}),recordResult:e=>received=e})});
  c.reactor.react({inventory:{}});c.recordResult({outcome:'failure'},{skill:'craft'});assert.equal(received.outcome,'failure');
  c.reactor.react({inventory:{},equipment:{chest:{item:'minecraft:iron_chestplate',count:1}}});assert.equal(c.snapshot().status,'completed');
});
test('native expedition constructs with portal skills and hunting policy without a server',async()=>{
  const client=createOMConnect();const expedition=createEndExpedition({client,worldId:'unit-expedition'});
  const o={dimension:'minecraft:overworld',self:{position:{x:0,y:64,z:0},health:20,food:20,freeInventorySlots:36},inventory:{},drops:[{id:'1',item:'minecraft:dirt',count:1,position:{x:2,y:64,z:0}},{id:'2',item:'minecraft:oak_log',count:1,position:{x:10,y:64,z:0}}]};
  assert.equal(expedition.brain.loot.react(o).action,null,'distant or disposable drops should not interrupt a campaign');
  o.drops[1].position.x=3;assert.equal(expedition.brain.loot.react(o).action.args.item,'minecraft:oak_log');
  assert.equal(expedition.snapshot().scenario.current,'stone-tools');await expedition.brain.stop();await client.close();
});
test('a return to lost End equipment bypasses coal and rubble while retaining food and weapons',async()=>{
  const client=createOMConnect();
  const p={x:.5,y:64,z:.5},end='minecraft:the_end',home='minecraft:overworld';
  const scenario={schemaVersion:1,name:'Retrace',steps:[
    {id:'entry',type:'travel',dimension:end},{id:'fight',type:'dragon'}]};
  const expedition=createEndExpedition({client,worldId:'return-drops',scenario,portalSurvey:true,manageSpoil:true,
    recoverDrops:true,deathMemory:{at:Date.now(),dimension:end,position:{...p,x:61}}});
  const o={dimension:end,self:{position:p,health:20,food:20,freeInventorySlots:36,onGround:true},
    entities:[],inventory:{},world:{sampledBlocks:[]},endgame:{}};
  const seek=item=>expedition.brain.loot.react({...o,drops:[{id:'7',item:'minecraft:'+item,count:1,position:{...p,x:5.5}}]}).action;
  try{
    expedition.controller.reactor.react(o);
    assert.equal(expedition.controller.snapshot().current,'fight');
    assert.equal(seek('cobblestone')?.skill,'collect');
    o.dimension=home;
    expedition.controller.reactor.react(o);
    for(const item of ['coal','cobblestone'])assert.equal(seek(item),null,item);
    for(const item of ['bread','iron_sword','bow','arrow'])assert.equal(seek(item)?.skill,'collect',item);
    o.dimension=end;
    expedition.controller.reactor.react(o);
    for(const item of ['coal','cobblestone'])assert.equal(seek(item)?.skill,'collect',item);
  }finally{await expedition.brain.stop();await client.close();}
});
test('a survey miner leaves extra rubble until it needs the travelling reserve',async()=>{
  const client=createOMConnect();
  const scenario={schemaVersion:1,name:'Mining to travel',steps:[
    {id:'iron-equipment',type:'resources',targets:{'minecraft:iron_pickaxe':1}},
    {id:'travel-kit',type:'resources',targets:{'minecraft:cobblestone':144}}]};
  const expedition=createEndExpedition({client,worldId:'mining-budget',scenario,portalSurvey:true,manageSpoil:true});
  const p={x:.5,y:33,z:.5};
  const o={dimension:'minecraft:overworld',self:{position:p,health:20,food:20,freeInventorySlots:15},entities:[],
    inventory:{'minecraft:cobblestone':50},world:{sampledBlocks:[]},
    drops:[{id:'9',item:'minecraft:cobblestone',position:{...p,x:3.5},count:1}]};
  const pick=()=>expedition.brain.loot.react(o).action?.args.item;
  try{
    assert.equal(pick(),undefined);
    o.drops.push({id:'10',item:'minecraft:raw_iron',position:{...p,x:4},count:1});
    assert.equal(pick(),'minecraft:raw_iron');
    o.drops.pop();
    o.inventory['minecraft:cobblestone']=12;
    assert.equal(pick(),'minecraft:cobblestone');
    Object.assign(o.inventory,{'minecraft:cobblestone':50,'minecraft:iron_pickaxe':1});
    expedition.controller.reactor.react(o);
    assert.equal(expedition.snapshot().scenario.current,'travel-kit');
    assert.equal(pick(),'minecraft:cobblestone');
    o.inventory['minecraft:cobblestone']=144;
    assert.equal(pick(),undefined);
    o.drops[0].item='minecraft:cobbled_deepslate';
    assert.equal(pick(),undefined,'do not turn back for the secondary building reserve');
  }finally{await expedition.brain.stop();await client.close();}
});
test('a survey with scarce slots does not turn back for incidental monster drops or saplings',async()=>{
  const client=createOMConnect();
  const scenario={schemaVersion:1,name:'Loot budget',steps:[
    {id:'kit',type:'resources',targets:{'minecraft:bone':2,'minecraft:arrow':32}}]};
  const expedition=createEndExpedition({client,worldId:'transit-drops',scenario,portalSurvey:true,manageSpoil:true});
  const p={x:.5,y:64,z:.5},o={dimension:'minecraft:overworld',self:{position:p,health:20,food:20,
    freeInventorySlots:3},entities:[],inventory:{},world:{sampledBlocks:[]}};
  const seek=item=>{
    o.drops=[{id:'8',item:'minecraft:'+item,count:1,position:{...p,x:5.5}}];
    return expedition.brain.loot.react(o).action;
  };
  try{
    for(const item of ['rotten_flesh','spider_eye','oak_sapling','birch_sapling','gunpowder'])
      assert.equal(seek(item),null,item);
    for(const item of ['bone','string','arrow','feather','obsidian'])assert.equal(seek(item)?.skill,'collect',item);
    o.inventory['minecraft:bone']=2;
    assert.equal(seek('bone'),null);
  }finally{await expedition.brain.stop();await client.close();}
});

test('expedition water use at a dry mining site requires an explicit cooling option',async()=>{
  const scenario={schemaVersion:1,name:'Cooling',steps:[{id:'stock',type:'resources',targets:{'minecraft:obsidian':10}}]};
  for(const coolLava of [false,true]){
    const client=createOMConnect();
    const position={x:.5,y:64,z:.5};
    Object.assign(client.state,{position,health:20,food:20,onGround:true,dimension:'minecraft:overworld'});
    const block=name=>client.world.Block.fromStateId(client.registry.blocksByName[name].defaultState,0);
    const stone=block('stone'),air=block('air'),water=block('water');
    client.world.blockAt=p=>p.y>=64?air:p.x===2&&p.z===0&&p.y===63?water:stone;
    const exp=createEndExpedition({client,worldId:'bucket',scenario,coolLava});
    try{
      const o={dimension:client.state.dimension,self:client.state,entities:[],world:{sampledBlocks:[]},
        inventory:{'minecraft:bucket':1,'minecraft:diamond_pickaxe':1,'minecraft:stone_pickaxe':1}};
      assert.equal(exp.controller.reactor.react(o).action?.skill,coolLava?'fillWaterBucket':'navigate');
    }finally{await exp.brain.stop();await client.close();}
  }
});

test('only an opt-in expedition requests interrupted furnace tracking',async()=>{
  for(const enabled of [undefined,true]){
    const client=createOMConnect();
    const scenario={schemaVersion:1,name:'Interrupted furnace',steps:[
      {id:'iron',type:'resources',targets:{'minecraft:iron_ingot':2}}]};
    const options={client,scenario,worldId:'batch-recovery'};
    assert.throws(()=>createEndExpedition({...options,recoverSmelting:1}),/recoverSmelting/);
    const exp=createEndExpedition({...options,recoverSmelting:enabled});
    const furnace={name:'minecraft:furnace',position:{x:1,y:30,z:0}};
    client.world.blockAt=p=>p.x===1&&p.y===30&&p.z===0?{name:'furnace'}:null;
    const o={dimension:'minecraft:overworld',self:{position:{x:.5,y:30,z:.5},health:20,food:19,freeInventorySlots:20},entities:[],
      inventory:{'minecraft:oak_planks':2,'minecraft:raw_iron':2},world:{sampledBlocks:[furnace]}};
    try{
      const action=exp.controller.reactor.react(o).action;
      assert.equal(action.skill,'smelt');
      assert.equal(action.args.trackBatch,enabled);
    }finally{await exp.brain.stop();await client.close();}
  }
});

test('a longer action budget smelts three carried ores on two planks without searching for fuel',async()=>{
  for(const [actionTimeoutMs,raw,expected] of [[60000,3,3],[30000,3,2],[60000,2,2]]){
    const client=createOMConnect();
    const scenario={schemaVersion:1,name:'Fuel planning',steps:[
      {id:'iron',type:'resources',targets:{'minecraft:iron_ingot':6}}]};
    const exp=createEndExpedition({client,worldId:'fuel-plan',scenario,config:{actionTimeoutMs}});
    const furnace={name:'minecraft:furnace',position:{x:1,y:30,z:0}};
    client.world.blockAt=p=>p.x===1&&p.y===30&&p.z===0?{name:'furnace'}:null;
    const o={dimension:'minecraft:overworld',self:{position:{x:.5,y:30,z:.5},health:20,food:19,freeInventorySlots:20},entities:[],
      inventory:{'minecraft:oak_planks':2,'minecraft:raw_iron':raw},world:{sampledBlocks:[furnace]}};
    try{
      const action=exp.controller.reactor.react(o).action;
      assert.equal(action.skill,'smelt');
      assert.equal(action.args.count,expected);
      assert.equal(action.args.fuel,'minecraft:oak_planks');
    }finally{await exp.brain.stop();await client.close();}
  }
});
test('expedition restores learned planning and navigation across a resumed segment',async()=>{
  const worldId='unit-expedition-memory',client=createOMConnect();
  const first=createEndExpedition({client,worldId});
  client.emit('navigationStep',{from:{x:0,y:64,z:0},to:{x:1,y:64,z:0},dimension:'minecraft:overworld',kind:'walk',outcome:'failure'});
  const before={self:{position:{x:0,y:64,z:0},health:20},inventory:{},dimension:'minecraft:overworld',entities:[]};
  first.brain.cognition.record({before,after:before,action:{skill:'navigate',args:{x:1,y:64,z:0}},outcome:'failure'});
  const cognitionMemory=first.brain.cognition.export(),neuralMemory=first.brain.neural.export();
  await first.brain.stop();await client.close();
  const resumedClient=createOMConnect();const resumed=createEndExpedition({client:resumedClient,worldId,cognitionMemory,neuralMemory});
  assert.equal(resumed.brain.cognition.snapshot().samples,1);
  assert.equal(resumed.brain.neural.snapshot().samples,1);
  await resumed.brain.stop();await resumedClient.close();
});
