import { createCore } from './core.js';
import { createCombatReactor } from './combat.js';
import { createPlayerCompanion } from './player-companion.js';
import { createOMAdapter } from '../adapters/omconnect.js';
import {catalogFromMinecraftData} from './catalog.js';
import {createBlockTaxonomy} from './taxonomy.js';
import { isStorageBlock } from '../packages/omconnect/src/containers.js';
import { createLootReactor, createSurvivalReactor } from './survival-brain.js';
import { createNeedsReactor } from './needs.js';
import { createEquipmentReactor } from './equipment-policy.js';
import { createNightReactor } from './rest-policy.js';
import { createHuntingReactor } from './hunting.js';
import {createNeuralNavigator,attachNeuralNavigation} from './neural-navigation.js';
import {createNeuralPlanner} from './neural-planning.js';
import {createSpatialMemory} from './spatial-memory.js';
import {createExplorationPlanner} from './exploration-planner.js';
import {createActionEvidenceMemory} from './action-evidence.js';
import {NETHER_TRACKED_BLOCKS} from './nether.js';
import {createNavigationRecoveryReactor} from './navigation-recovery.js';
import {createWorldAtlas,attachWorldAtlas,worldAtlasScope} from './world-atlas.js';
import {createNavigationContextReader} from './navigation-context.js';

/** Policy belongs to OvermindMC; the transport only executes confirmed storage operations. */
export function createStorageReactor({ radius = 16, recheckMs = 60000, maxStacks = 54, items, mode = 'all', clock = Date.now } = {}) {
  if (!['all','team'].includes(mode) || !Number.isFinite(radius) || radius < 1 || radius > 64 || !Number.isInteger(recheckMs) || recheckMs < 1000 || !Number.isInteger(maxStacks) || maxStacks < 1 || maxStacks > 54 || items !== undefined && (!Array.isArray(items) || !items.length || items.length > 128 || items.some(i => typeof i !== 'string' || !/^(minecraft:)?[a-z0-9_]+$/.test(i)))) throw new Error("Wrong storage policy.");
  return { id: 'overmind:storage', apiVersion: 1,
    react(o) {
      if (!o.self?.position || o.self.health == null || o.self.health <= 8 || o.self.freeInventorySlots === 0) return { action: null, reason: "No safe way to pick up objects." };
      const p = o.self.position, now = clock();
      const candidates = (o.world?.storages || o.world?.sampledBlocks || []).filter(b => isStorageBlock(b.name))
        .map(b => ({ ...b, distance: Math.hypot(b.position.x - p.x, b.position.y - p.y, b.position.z - p.z) }))
        .filter(b => b.distance <= radius && !(o.storage || []).some(s => s.dimension === o.dimension && (b.key && b.key === s.key || (s.positions || [s.position]).some(p=>p.x===b.position.x&&p.y===b.position.y&&p.z===b.position.z)) && now - s.observedAt >= 0 && now - s.observedAt < recheckMs))
        .sort((a,b) => a.distance - b.distance);
      return candidates[0] ? { priority: mode==='team'?35:10, action: { skill: mode==='team'?'takeStorage':'lootChest', args: { ...candidates[0].position, maxStacks, ...(mode==='team'?{allocation:'team-supplies'}:{}), ...(items ? { items: [...items] } : {}) } }, reason: "Check the nearest observed storage." } : { action: null, reason: "No vault to check." };
    }
  };
}

/** Ready-to-use policy profile, still an ordinary extensible OvermindCore instance. */
export function createMinecraftBrain({ client, worldId, advisor, companion, actionEvidence = createActionEvidenceMemory({worldId}), config = {}, defense = {}, storage = {}, survival = {}, loot = {}, needs = {}, night = {}, hunting = {}, recovery = {}, equipment = true, neural = {}, cognition = {}, spatial = {}, worldIntelligence = {}, computation = {}, reactors = [], adapterOptions = {}, ...options } = {}) {
  if (!client || typeof worldId !== 'string' || !worldId.trim()) throw new Error("Need a client OMConnect and permanent worldId.");
  if(advisor && ['prioritize','cancel','plan','snapshot'].some(k=>typeof advisor[k]!=='function'))throw new TypeError('Configure the advisor with createGameAdvisor().');
  if(actionEvidence.worldId!==worldId)throw new Error("Failure memory belongs to another world.");
  const partner=companion?createPlayerCompanion({...companion,client,clock:options.clock??Date.now}):null;
  if (storage !== false && (!storage || typeof storage !== 'object' || Array.isArray(storage))) throw new Error("storage: parameters or false.");
  const thinking = cognition === false ? null : cognition.model || createNeuralPlanner({worldId,memory:cognition.memory});
  if (thinking && thinking.worldId !== worldId) throw new Error("The Planner belongs to another world.");
  client.planningPolicy = thinking;
  const atlas = spatial === false ? null : spatial.model || createSpatialMemory({ ...spatial, memory:spatial.memory??worldIntelligence?.memory?.landmarks??(worldIntelligence?.memory?.schemaVersion===1?worldIntelligence.memory:undefined), worldId });
  if (atlas && atlas.worldId !== worldId) throw new Error("Spatial memory belongs to another world.");
  const worldAtlas=worldIntelligence===false||!atlas?null:worldIntelligence.model||createWorldAtlas({...worldIntelligence,scope:worldIntelligence.scope||worldAtlasScope(client,worldId),landmarks:atlas});
  if(worldAtlas&&worldAtlas.worldId!==worldId)throw new Error('World atlas belongs to another world.');
  const previousLearning = options.learning ?? options.planning?.experience;
  const learning = thinking && previousLearning ? {worldId,assess:(...args)=>previousLearning.assess(...args),record:e=>{previousLearning.record(e);thinking.record(e);}} : thinking || previousLearning;
  const adapterCatalog=adapterOptions.catalog||catalogFromMinecraftData(client.registry,{recipeBook:client.recipeBook});
  const adapterTaxonomy=adapterOptions.taxonomy||createBlockTaxonomy(adapterCatalog);
  const storageNames = client.registry.blocksArray.filter(b=>isStorageBlock(b.name)).map(b=>'minecraft:'+b.name);
  const defaults=['#logs', '#ores', '#workstations', '#crops','#beds','stone','cobblestone','deepslate','cobbled_deepslate','blackstone']
    .filter(name=>name.startsWith('#')?adapterTaxonomy.members(name.slice(1)).length>0:Boolean(client.registry.blocksByName[name]));
  const trackedBlocks = [...new Set([...(adapterOptions.trackedBlocks || defaults),...NETHER_TRACKED_BLOCKS.filter(n=>client.registry.blocksByName[n]), ...(storage === false ? [] : storageNames)])];
  const explorer = computation === false ? null : computation.planner || createExplorationPlanner({ world: client.world, pool: computation.pool, atlas:worldAtlas, onReady: () => client.emit('planningReady') });
  const survivalReactor = survival===false ? null:createSurvivalReactor({client,spatial:atlas,explorationPlanner:explorer,...survival,actionEvidence});
  const lootReactor = loot===false ? null:createLootReactor({peer:survival?.peer,...loot});
  const nightReactor=night===false?null:createNightReactor(night);
  const huntingReactor=hunting===false?null:createHuntingReactor(hunting);
  const recoveryReactor=recovery===false?null:createNavigationRecoveryReactor({client,...recovery});
  const needsReactor=needs===false?null:createNeedsReactor({client,...needs});
  const adapter = createOMAdapter(client, { verifyResults:true,...adapterOptions, catalog:adapterCatalog,taxonomy:adapterTaxonomy,trackedBlocks });
  const combatReactor=createCombatReactor({ attackPlayers: true, retaliationHits: 2, retaliationWindowMs: 10000, pathRetreat:client.describe?.().skills?.includes('evade')??false, ...defense, ...(partner?{attackPlayers:false}:{}) });
  const policies=[combatReactor,equipment?createEquipmentReactor():null,nightReactor,huntingReactor,recoveryReactor,
    storage===false?null:createStorageReactor(storage),lootReactor,needsReactor,survivalReactor].filter(Boolean).concat(reactors);
  // A lower priority is insufficient. Some reactors advance checkpoints or claim drops in react().
  const duringCoop=reactor=>{
    if(['overmind:combat','overmind:equipment','overmind:end-safety'].includes(reactor.id))return reactor;
    return {...reactor,react(o){
      if(!partner.active())return reactor.react(o);
      if(reactor===needsReactor){
        const needs=reactor.react(o);
        if(['eat','craft'].includes(needs.action?.skill))return needs;
      }
      return {action:null,reason:'Paused while accompanying the player.'};
    }};
  };
  if (atlas) {
    const observe = adapter.observe;
    let lastFlush=0;
    adapter.observe = async context => { const o = await observe(context); (worldAtlas||atlas).observe(o, { getBlock: p => client.world.blockAt(p) }); if(worldAtlas&&Date.now()-lastFlush>=5000){worldAtlas.flush();lastFlush=Date.now();}return o; };
  }
  const brain = createCore({ ...options, learning,cognitive:options.cognitive===false?false:{...options.cognitive,assess:options.cognitive?.assess||(thinking?((observation,action)=>thinking.assess(observation,action)):undefined)},
    config: { schemaVersion: 4, name: client.options.username, tickIntervalMs: 100, actionTimeoutMs: 30000, ...config, worldId },
    adapter,
    reactors:partner?[...policies.map(duringCoop),partner.reactor]:policies
  });
  brain.eyes=adapter.eyes;
  combatReactor.attach(brain);
  survivalReactor?.attach(brain);lootReactor?.attach(brain);
  nightReactor?.attach(brain);
  huntingReactor?.attach(brain);
  recoveryReactor?.attach(brain);
  needsReactor?.attach(brain);
  const contextReader=worldAtlas?createNavigationContextReader({client,atlas:worldAtlas}):null;
  let model;
  if(neural!==false){
    model=neural.model||createNeuralNavigator({worldId,memory:neural.memory});
    if(model.worldId!==worldId)throw new Error("Neirose is the property of another world.");
    brain.neural=model;
  }
  let detachNeural,detachAtlas;
  const attach=()=>{
    partner?.attach(brain);
    if(advisor)client.gameAdvisor=advisor;
    if(model&&!detachNeural){client.detachNeuralNavigation?.();detachNeural=attachNeuralNavigation(client,model,{contextReader});client.detachNeuralNavigation=detachNeural;}
    if(worldAtlas&&!detachAtlas)detachAtlas=attachWorldAtlas(client,worldAtlas);
    client.off('end',onEnd);client.once('end',onEnd);
  };
  const detach=()=>{
    partner?.detach();
    if(advisor && client.gameAdvisor===advisor){advisor.cancel(client);delete client.gameAdvisor;}
    adapter.dispose();detachNeural?.();detachAtlas?.();detachNeural=detachAtlas=null;contextReader?.clear();client.off('end',onEnd);explorer?.invalidate();};
  const onEnd=()=>{detach();explorer?.close();};
  brain.advisor=advisor??null;
  brain.companion=partner;
  attach();
  const start=brain.start.bind(brain),stop=brain.stop.bind(brain);
  brain.start=(...args)=>{attach();return start(...args);};
  brain.stop=async()=>{try{return await stop();}finally{detach();let remaining=worldAtlas?.snapshot().pendingWrites||0;while(remaining>0){const written=worldAtlas.flush({limit:256});if(!written)break;remaining-=written;}}};
  brain.perception=adapter.perception;brain.combatPolicy=combatReactor;brain.actionEvidence=actionEvidence;brain.computation=explorer;brain.spatial=atlas;brain.atlas=worldAtlas;brain.navigationContext=contextReader;brain.cognition=thinking;brain.survival=survivalReactor;brain.loot=lootReactor;return brain;
}
