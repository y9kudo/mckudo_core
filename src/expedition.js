import {createDeathRecovery} from './death-recovery.js';
import {interruptedSmelt} from '../packages/omconnect/src/crafting.js';
import {isTransientFailure} from './transient-failure.js';
import {createScenario} from './scenario.js';
import {catalogFromMinecraftData} from './catalog.js';
import {createMinecraftBrain} from './minecraft-brain.js';
import {createSurvivalReactor} from './survival-brain.js';
import {isAir,isFullBlock,isHazard} from './navigation.js';
import {createDragonPolicy} from './dragon-brain.js';
import {createMiningSpoilReactor} from './mining-spoil.js';
import {createEndSafetyReactor} from './endgame.js';
import {createExplorationPlanner} from './exploration-planner.js';
import {createCampaignJournal} from './campaign-journal.js';
import {createNetherReactor,NETHER_TRACKED_BLOCKS} from './nether.js';
import {createNavigationGoal} from './navigation-goal.js';
import {hasOpenSky} from './home-route.js';
import {createPortalSurvey} from './portal-survey.js';
import {createTerrainTraveller} from './terrain-traveller.js';
import {createFletcherSupply} from './fletcher-supplies.js';
import {createNightCamp} from './night-camp.js';
import {createTravelSupplies,crystalReserve} from './travel-supplies.js';

/** A reusable objective; the launcher only connects, records evidence and enforces a deadline. */
export function endExpeditionScenario(){
  return {schemaVersion:1,name:'From an empty inventory to the End',steps:[
    {id:'stone-tools',type:'resources',targets:{'minecraft:stone_pickaxe':1,'minecraft:furnace':1,'minecraft:stone_sword':1}},
    {id:'first-shelter',type:'shelter'},
    {id:'early-shield',type:'resources',targets:{'minecraft:shield':1}},
    {id:'iron-equipment',type:'resources',targets:{'minecraft:iron_pickaxe':1,'minecraft:iron_sword':1,'minecraft:iron_chestplate':1}},
    {id:'portal-materials',type:'resources',targets:{'minecraft:diamond_pickaxe':1,'minecraft:obsidian':14,'minecraft:flint_and_steel':1}},
    {id:'build-nether-portal',type:'netherPortal'},
    {id:'enter-nether',type:'travel',dimension:'minecraft:the_nether'},
    {id:'blaze-rods',type:'blazeRods',count:10},
    {id:'return-overworld',type:'travel',dimension:'minecraft:overworld'},
    {id:'ender-pearls',type:'enderPearls',count:20},
    {id:'craft-eyes',type:'eyes',count:20},
    {id:'find-stronghold',type:'stronghold'},
    {id:'activate-end-portal',type:'endPortal'},
    {id:'enter-end',type:'travel',dimension:'minecraft:the_end'}
  ]};
}

/** Focused fresh-spawn integration profile, stopping after an observed Nether visit. */
export function netherVisitScenario(){
  const base=endExpeditionScenario(),end=base.steps.findIndex(step=>step.id==='enter-nether');
  const steps=base.steps.slice(0,end+1).filter(step=>step.type!=='shelter');
  Object.assign(steps[0].targets,{'#logs':8,'minecraft:crafting_table':1});
  steps.splice(steps.findIndex(step=>step.id==='portal-materials'),0,{id:'nether-preparation',type:'resources',targets:{'minecraft:golden_boots':1,'minecraft:cobblestone':32}});
  steps.push({id:'explore-nether',type:'netherResources',targets:{'minecraft:netherrack':8,'minecraft:quartz':4},exploreDistance:12});
  return {schemaVersion:1,name:'Fresh spawn to a Nether exploration',steps};
}

export function dragonExpeditionScenario(){
  const scenario=endExpeditionScenario();scenario.name='From an empty inventory to the Ender Dragon';
  const prepare=scenario.steps.findIndex(s=>s.id==='build-nether-portal');
  scenario.steps.splice(prepare,0,{id:'dragon-supplies',type:'resources',targets:{'minecraft:iron_helmet':1,'minecraft:iron_leggings':1,'minecraft:iron_boots':1,'minecraft:shield':1,'minecraft:bow':1,'minecraft:arrow':128,'minecraft:cobblestone':128}});
  scenario.steps.push({id:'defeat-dragon',type:'dragon'});return scenario;
}

/** Complete campaign definition, including a reusable multi-resource Nether objective. */
export function fullExpeditionScenario({returnHome=false,compactPortal=false}={}){
  const scenario=dragonExpeditionScenario();scenario.name='OvermindMC: fresh spawn to the Ender Dragon';
  if(typeof compactPortal!=='boolean')throw new TypeError('compactPortal must be boolean.');
  if(compactPortal){
    const stock=scenario.steps.find(s=>s.id==='portal-materials').targets;
    stock['minecraft:obsidian']=10;
    stock['minecraft:cobblestone']=4;
    scenario.steps.find(s=>s.type==='netherPortal').compact=true;
  }
  Object.assign(scenario.steps[0].targets,{'#logs':8,'minecraft:crafting_table':1});
  const home=scenario.steps.splice(scenario.steps.findIndex(s=>s.id==='first-shelter'),1)[0];
  scenario.steps.splice(scenario.steps.findIndex(s=>s.id==='iron-equipment')+1,0,home);
  const enter=scenario.steps.findIndex(s=>s.id==='enter-nether');
  scenario.steps.splice(enter,0,{id:'nether-supplies',type:'resources',targets:{'minecraft:golden_boots':1,'minecraft:gold_ingot':16,'minecraft:coal':16,'minecraft:cooked_beef':16,'minecraft:crafting_table':1,'minecraft:furnace':1}});
  const rods=scenario.steps.find(s=>s.id==='blaze-rods');rods.type='netherResources';delete rods.count;
  rods.targets={'minecraft:blaze_rod':10,'minecraft:ender_pearl':24,'minecraft:nether_wart':3,'minecraft:soul_sand':1};
  scenario.steps=scenario.steps.filter(s=>s.id!=='ender-pearls');
  if (returnHome) {
    scenario.name = 'Arthas: fresh spawn to the End and back';
    scenario.steps.push({id:'exit-end', type:'travel', dimension:'minecraft:overworld'});
  }
  return scenario;
}

/** Alternative fresh-spawn journey for a world that may contain an active
 * End portal. No seed, coordinates or server commands are part of the route.
 * Keep the ordinary Nether and Eye route as a separate objective. */
export function activePortalExpeditionScenario({returnHome=false,visitNether=false}={}){
  if(typeof returnHome!=='boolean')throw new TypeError('returnHome must be boolean.');
  if(typeof visitNether!=='boolean')throw new TypeError('visitNether must be boolean.');
  const base=fullExpeditionScenario({returnHome});
  const gear=base.steps.filter(s=>['stone-tools','early-shield','iron-equipment'].includes(s.id));
  // Tool targets are resolved before the bulk log class. The shovel also
  // serves the later flint, earth and snow collection stages.
  Object.assign(gear[0].targets,{'minecraft:stone_axe':1,'minecraft:stone_shovel':1,'#logs':visitNether?22:16});
  const nether=visitNether?[
    {id:'nether-equipment',type:'resources',targets:{'minecraft:golden_boots':1,'minecraft:flint_and_steel':1,
      'minecraft:stone_pickaxe':2,'minecraft:diamond_pickaxe':1}},
    {id:'portal-materials',type:'resources',targets:{'minecraft:obsidian':10,'minecraft:cobblestone':48,
      'minecraft:flint_and_steel':1}},
    {id:'build-nether-portal',type:'netherPortal',compact:true},
    {id:'enter-nether',type:'travel',dimension:'minecraft:the_nether'},
    {id:'nether-expedition',type:'netherResources',targets:{'minecraft:netherrack':8,'minecraft:quartz':2},exploreDistance:8},
    {id:'return-overworld',type:'travel',dimension:'minecraft:overworld'}
  ]:[];
  const route=base.steps.filter(s=>['stronghold','endPortal','dragon'].includes(s.type)||
    s.type==='travel'&&['enter-end','exit-end'].includes(s.id));
  route.find(s=>s.type==='endPortal').id='verify-end-portal';
  return {schemaVersion:1,name:'Arthas Survival expedition via a naturally active portal',steps:[
    ...gear,
    {id:'travel-armor',type:'resources',targets:{'minecraft:iron_helmet':1,'minecraft:iron_leggings':1,
      ...(visitNether?{'minecraft:bucket':1}:{'minecraft:iron_boots':1})}},
    ...nether,
    {id:'travel-kit',type:'resources',targets:{'minecraft:iron_pickaxe':1,'minecraft:iron_sword':1,
      'minecraft:shield':1,'minecraft:crafting_table':1,'minecraft:cobblestone':144,'#logs':10,
      'minecraft:stone_pickaxe':2,'minecraft:stone_shovel':1,'minecraft:furnace':1,...(visitNether?{}:{'minecraft:bucket':1})}},
    ...route
  ]};
}

/** Bounded excavation near a measured stronghold area, with no hidden coordinates. */
function strongholdSearch(client){
  const visited=new Set();let pending=null;
  const block=p=>client.world.blockAt(p),key=p=>`${p.x},${p.y},${p.z}`;
  const safe=p=>{
    const b=block(p);if(!b?.diggable||b.hardness<0||isHazard(b))return false;
    return [[0,1,0],[1,0,0],[-1,0,0],[0,0,1],[0,0,-1]].every(([x,y,z])=>{const n=block({x:p.x+x,y:p.y+y,z:p.z+z});return n&&!isHazard(n)&&!(y&&/sand|gravel|anvil|dripstone/.test(n.name));});
  };
  return (o,estimate)=>{
    const here=Object.fromEntries(['x','y','z'].map(k=>[k,Math.floor(o.self.position[k])]));visited.add(key(here));
    if(visited.size>2048)visited.delete(visited.values().next().value);
    if(pending&&key(pending)===key(here))pending=null;
    const nexts=pending?[pending]:[[1,0],[-1,0],[0,1],[0,-1]].map(([x,z])=>({x:here.x+x,y:Math.max(client.world.minY+2,here.y-1),z:here.z+z})).sort((a,b)=>Math.hypot(a.x-estimate.x,a.z-estimate.z)-Math.hypot(b.x-estimate.x,b.z-estimate.z));
    for(const next of nexts){
      if(visited.has(key(next))||!isFullBlock(block({...next,y:next.y-1})))continue;
      const cells=[{...next,y:here.y+1},{...next,y:here.y},next];
      if(cells.some(p=>!isAir(block(p))&&!safe(p)))continue;
      const dig=cells.find(p=>!isAir(block(p)));pending=next;
      return {priority:10,action:dig?{skill:'dig',args:{...dig,block:'minecraft:'+block(dig).name}}:{skill:'navigate',args:{...next,range:0,bridge:false}},reason:"Examine the safe ladder in the measured area of the fortress."};
    }
    pending=null;return null;
  };
}

export function createEndExpedition({client,worldId,advisor,companion,manageSpoil=false,coolLava=false,recoverSmelting=false,recoverDrops=false,portalSurvey=false,villageSupplies=portalSurvey,deathMemory,scenario=portalSurvey?activePortalExpeditionScenario():endExpeditionScenario(),config={},cognitionMemory,neuralMemory,checkpoint,clock=Date.now}={}){
  if(!client?.registry)throw new Error("Expedition needs a client OMConnect.");
  if(typeof manageSpoil!=='boolean')throw new TypeError('manageSpoil must be boolean.');
  if(typeof recoverSmelting!=='boolean')throw new TypeError('recoverSmelting must be boolean.');
  if(typeof coolLava!=='boolean')throw new TypeError('coolLava must be boolean.');
  if(typeof portalSurvey!=='boolean')throw new TypeError('portalSurvey must be boolean.');
  if(typeof villageSupplies!=='boolean')throw new TypeError('villageSupplies must be boolean.');
  const reserves={};
  for(const step of scenario.steps)for(const [name,count] of Object.entries(step.targets??{}))reserves[name]=Math.max(reserves[name]||0,count);
  if(typeof recoverDrops!=='boolean')throw new TypeError('recoverDrops must be a boolean.');
  const recovery=recoverDrops?createDeathRecovery({client,clock,memory:deathMemory}):null;
  const batches=recoverSmelting?[{id:'overmind:resume-smelting',apiVersion:1,react(o){
    const args=interruptedSmelt(client),p=o.self?.position;
    if(!args||!p||!o.self.onGround||o.self.health<14||o.self.food<=6||
      o.entities?.some(e=>e.hostile&&e.position&&Math.hypot(p.x-e.position.x,p.y-e.position.y,p.z-e.position.z)<16))
      return {action:null,reason:'No interrupted batch is safe to resume.'};
    return {priority:28,action:{skill:'smelt',args},reason:'Finish the interrupted batch at the confirmed personal furnace.'};
  }}]:[];
  const spoil=manageSpoil?createMiningSpoilReactor({client,clock,targets:reserves,survey:portalSurvey}):null;
  const catalog=catalogFromMinecraftData(client.registry,{recipeBook:client.recipeBook}),failures=new Map(),dragonCombat=createDragonPolicy({client,preferRange:true});
  const explorer=createExplorationPlanner({world:client.world,onReady:()=>client.emit('planningReady')});
  let brain,stageTargets={};
  const roundTrip=scenario.steps.at(-2)?.type==='dragon' && scenario.steps.at(-1)?.type==='travel' && scenario.steps.at(-1).dimension==='minecraft:overworld';
  const objective=roundTrip?'exit-end':scenario.steps.some(s=>s.type==='dragon')?'defeat-dragon':scenario.steps.at(-1).type==='netherResources'?'visit-nether':'enter-end';
  const journal=createCampaignJournal({clock,objective});
  const resources = targets => createSurvivalReactor({
    client, catalog, targets, priority:10, spatial:brain?.spatial, explorationPlanner:explorer, clock,
    maxSmeltBatch:(config.actionTimeoutMs??60000)>=50000?3:2,
    coolLava,
    actionEvidence:brain?.actionEvidence
  });
  const controller=createScenario({scenario,catalog,getBlock:p=>client.world.blockAt(p),strongholdSearch:strongholdSearch(client),explorationPlanner:explorer,memory:checkpoint,isOutdoor:position=>hasOpenSky({position,getBlock:p=>client.world.blockAt(p),maxY:client.world.minY+client.world.height}),
    navigationFactory:step=>createNavigationGoal({client,position:step.position,range:step.range,bridge:step.bridge,excavate:step.excavate,catalog,clock,resourceFactory:resources}),
    netherFactory:(step,memory)=>createNetherReactor({client,catalog,targets:step.targets,exploreDistance:step.exploreDistance,explorationPlanner:explorer,memory,clock,resourceFactory:resources}),
    village:villageSupplies?createFletcherSupply({client,clock,resourceFactory:resources}):null,
    travelSupplies:villageSupplies?createTravelSupplies({client,clock,resourceFactory:resources,
      requireWater:portalSurvey&&!!reserves['minecraft:bucket']}):null,
    portalSurvey:portalSurvey?createPortalSurvey({client,clock,memory:checkpoint?.survey,resourceFactory:resources}):null,
    portalTraveller:createTerrainTraveller({client,clock}),maxY:client.world.minY+client.world.height,
    resourceFactory:resources,dragonCombat});
  controller.reactor.failureScope='action';controller.reactor.managesRetries=true;
  const failureKey=(dimension,action)=>JSON.stringify([dimension,action]);
  const react=controller.reactor.react;
  const managedStages=new Set(scenario.steps.filter(s=>s.type==='resources').map(s=>s.id));
  const journeys=new Set(scenario.steps.filter(s=>s.type==='stronghold'||s.type==='resources'&&s.targets['minecraft:arrow']).map(s=>s.id));
  const camp=villageSupplies?createNightCamp({client,clock,cookAtCamp:recoverSmelting,travelling:()=>journeys.has(controller.snapshot().current)}):null;
  const stockLimits={
    'minecraft:dirt':0,'minecraft:egg':0,'minecraft:cobblestone':144,'minecraft:cobbled_deepslate':64,
    'minecraft:granite':0,'minecraft:diorite':0,'minecraft:andesite':0,'minecraft:tuff':0,'minecraft:clay_ball':0,
    'minecraft:iron_bars':0,'minecraft:end_stone':0,'minecraft:gravel':16,
    ...(manageSpoil?{'minecraft:netherrack':0,'minecraft:moss_block':0}:{}),
    ...(portalSurvey&&manageSpoil?{'minecraft:snowball':Math.max(48,reserves['minecraft:snowball']||0)}:{})
  };
  // A trip to a nearby drop costs time and a slot. Leave incidental
  // drops in place unless the mission explicitly asks for them.
  if(portalSurvey&&manageSpoil){
    for(const name of ['dirt','cobbled_deepslate']){
      const item='minecraft:'+name;
      stockLimits[item]=Math.max(reserves[item]||0,reserves[name]||0);
    }
    for(const name of Object.keys(client.registry.itemsByName)){
      if(!/^(?:rotten_flesh|bone|spider_eye|gunpowder|.*_sapling)$/.test(name))continue;
      const item='minecraft:'+name;
      stockLimits[item]=Math.max(reserves[item]||reserves[name]||0,
        name.endsWith('_sapling')?reserves['#saplings']||0:0);
    }
  }
  // Most shaft debris is picked up naturally on the next step. Save
  // deliberate detours for scarce items until packing for the journey.
  const mining=new Set(['stone-tools','early-shield','iron-equipment','travel-armor','nether-equipment']);
  const updateStockLimits=(id,dimension=client.state?.dimension)=>{
    if(companion)stageTargets=scenario.steps.find(s=>s.id===id)?.targets??{};
    if(!portalSurvey||!manageSpoil)return;
    const stage=scenario.steps.find(s=>s.id===id);
    // Do not walk back into a crater for loose mining debris while
    // returning to lost equipment. Keep meals and weapons available.
    const returning=stage?.type==='dragon'&&dimension==='minecraft:overworld'&&
      recovery?.snapshot()?.dimension==='minecraft:the_end';
    if(returning)stockLimits['minecraft:coal']=0;
    else delete stockLimits['minecraft:coal'];
    stockLimits['minecraft:cobblestone']=returning?0:Math.max(mining.has(id)?40:144,stage?.targets?.['minecraft:cobblestone']||0);
  };
  updateStockLimits(controller.snapshot().current);
  controller.reactor.react=o=>{
    if(brain?.companion?.active())return {action:null,reason:'The player has paused the expedition for co-op.'};
    const decision=react(o), stage=controller.snapshot();
    if(recoverSmelting&&decision.action?.skill==='smelt')decision.action.args.trackBatch=true;
    updateStockLimits(stage.current,o.dimension);
    journal.observe({scenario:stage,self:{...o.self,dimension:o.dimension,onGround:o.self.onGround??client.state.onGround},inventory:o.inventory,endgame:o.endgame});
    // The resource planner already filters individual actions before ranking them.
    // A second timer here used to discard its new decision after a wall changed.
    if (!decision.action || managedStages.has(stage.current)) return decision;
    const failed=failures.get(failureKey(o.dimension,decision.action));
    return failed&&failed.until>clock()?{action:null,reason:"Pause after a mistake: "+failed.reason}:decision;
  };
  brain=createMinecraftBrain({client,worldId,advisor,clock,
    companion:companion?{...companion,getTargets:()=>stageTargets}:false,computation:{planner:explorer},config:{actionTimeoutMs:60000,...config},survival:false,storage:false,night:{},loot:{radius:8,stockLimits},cognition:{memory:cognitionMemory},neural:{memory:neuralMemory},
    defense:{attackPlayers:false},hunting:{foodReserve:villageSupplies?16:6,projectileReserve:villageSupplies&&portalSurvey&&scenario.steps.some(s=>s.type==='dragon')?crystalReserve:0,radius:villageSupplies?24:16,targets:villageSupplies&&!portalSurvey?{feather:24}:{},prepareWool:true},reactors:[createEndSafetyReactor({client}),...(camp?[camp]:[]),...(spoil?[spoil]:[]),...(recovery?[recovery]:[]),...batches,controller.reactor],
    adapterOptions:{trackedBlocks:['#logs','#ores','#workstations','#crops','#beds','stone','cobblestone','deepslate','cobbled_deepslate','blackstone','obsidian','gravel','end_portal','end_portal_frame',...NETHER_TRACKED_BLOCKS].filter(n=>n.startsWith('#')||client.registry.blocksByName[n])}});
  camp?.attach(brain);
  if(recovery){
    let detach;
    const release=()=>{detach?.();detach=undefined;client.off('end',release);};
    const attach=()=>{if(!detach){detach=recovery.attach(brain);client.once('end',release);}};
    const start=brain.start.bind(brain),stop=brain.stop.bind(brain);
    brain.start=(...args)=>{attach();return start(...args);};
    brain.stop=async()=>{try{return await stop();}finally{release();}};
    attach();
  }
  let current=null,currentDimension=null;
  brain.on('action:start',e=>{current=e.id===controller.reactor.id?e.action:null;currentDimension=client.state.dimension;});
  brain.on('action:finish',e=>{
    if(e.rule!==controller.reactor.id||!current)return;
    controller.recordResult(e,current);const key=failureKey(currentDimension,current);
    if(e.outcome==='failure' && isTransientFailure(e.failure?.code)){
      failures.set(key,{action:structuredClone(current),dimension:currentDimension,attempts:0,until:clock()+300,reason:e.detail});
    } else if(e.outcome==='failure'){const attempts=(failures.get(key)?.attempts||0)+1;failures.set(key,{action:structuredClone(current),dimension:currentDimension,attempts,until:clock()+Math.min(60000,2000*2**Math.min(5,attempts)),reason:e.detail});}
    else if(e.outcome==='success')failures.delete(key);
    if(failures.size>256)failures.delete(failures.keys().next().value);current=null;
  });
  return {brain,controller,companion:brain.companion,deathMemory:()=>recovery?.snapshot()??null,snapshot:()=>({...(brain.companion?{companion:brain.companion.snapshot()}:{}),scenario:controller.snapshot(),progress:journal.observe({scenario:controller.snapshot(),self:client.state,inventory:client.inventory.snapshot(),endgame:client.endgame}),dragon:dragonCombat.snapshot(),failures:structuredClone([...failures.values()])})};
}
