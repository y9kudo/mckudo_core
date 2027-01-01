import { jsonCopy } from './config.js';
import { createBlockTaxonomy } from './taxonomy.js';
import { createResourceReactor, planExploration } from './exploration.js';
import { createNetherPortalBlueprint, planNetherPortal, observedNetherPortalFrame, triangulateEyes, fortressEvidence, dragonDecision } from './endgame.js';
import {blockKey,createGroundShelterBlueprint,findGroundShelterSite,planConstruction} from './construction.js';
import {confirmedReturn} from './expedition-evidence.js';
import {recordHomeTrail,homeReturnWaypoint} from './home-route.js';
import {isAir,isFullBlock} from './navigation.js';
import {findPortalSite,portalWorkPosition} from './portal-site.js';
import {surfaceCourse} from './terrain-traveller.js';
import {crystalReserve,crystalWeapon,travelStock} from './travel-supplies.js';
const fields = { resources: ['targets'], netherResources:['targets','exploreDistance'], shelter:['repairEntrance'], swim:['position'], navigate: ['position','range','bridge','excavate'], collect: ['item', 'count'], netherPortal: ['origin', 'axis', 'compact'], travel: ['dimension'], blazeRods: ['count'], enderPearls: ['count'], eyes: ['count'], stronghold: [], endPortal: [], dragon: [] };
const namespaced = s => typeof s === 'string' && /^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(s);
export function validateScenario(input) {
  const s = jsonCopy(input);
  const keys = (o, allowed, path) => { if (!o || typeof o !== 'object' || Array.isArray(o) || Object.keys(o).some(k => !allowed.includes(k))) throw new Error(`${path}: unknown field or incorrect object.`); };
  keys(s, ['schemaVersion', 'name', 'steps'], 'scenario');
  if (s.schemaVersion !== 1 || typeof s.name !== 'string' || !s.name.trim() || s.name.length > 80 || !Array.isArray(s.steps) || !s.steps.length || s.steps.length > 64) throw new Error("Scenario: schemaVersion 1, name and 1–64 steps.");
  const ids = new Set();
  for (const step of s.steps) {
    if (!step || typeof step.type !== 'string' || !Object.hasOwn(fields, step.type)) throw new Error(`Unknown type of phase: ${step?.type}.`);
    keys(step, ['id', 'type', ...fields[step.type]], `steps.${step.id}`);
    if (typeof step.id !== 'string' || !/^[a-z0-9_-]{1,64}$/.test(step.id) || ids.has(step.id)) throw new Error("The stages must have unique id: a-z, 0-9, _ or -.");
    ids.add(step.id);
    if (step.type === 'resources'||step.type==='netherResources') {
      if (!step.targets || typeof step.targets !== 'object' || Array.isArray(step.targets) || !Object.keys(step.targets).length || Object.keys(step.targets).length > 32 || Object.entries(step.targets).some(([k, n]) => !(namespaced(k) || /^#[a-z0-9_:.-]+$/.test(k)) || !Number.isInteger(n) || n < 1 || n > 4096)) throw new Error("resources.targets: ID/#grade and number 1–4096.");
    }
    if(step.type==='netherResources'&&step.exploreDistance!==undefined&&(!Number.isFinite(step.exploreDistance)||step.exploreDistance<0||step.exploreDistance>128))throw new Error('netherResources.exploreDistance: 0–128 blocks.');
    if(step.type==='navigate'||step.type==='swim'){
      keys(step.position,['x','y','z'],`steps.${step.id}.position`);
      if(!['x','y','z'].every(k=>Number.isInteger(step.position[k])&&Math.abs(step.position[k])<=30000000))throw new Error("navigate.position: integer coordinates x, y, z within the world.");
      if(step.range!==undefined&&(!Number.isInteger(step.range)||step.range<0||step.range>8))throw new Error("navigate.range: an integer 0–8.");
      for(const k of ['bridge','excavate'])if(step[k]!==undefined&&typeof step[k]!=='boolean')throw new Error(`navigate.${k}: true or false.`);
    }
    if (['collect', 'blazeRods', 'enderPearls', 'eyes'].includes(step.type) && (!Number.isInteger(step.count) || step.count < 1 || step.count > 64)) throw new Error(`${step.type}.count: 1–64.`);
    if (step.type === 'collect' && !namespaced(step.item)) throw new Error('collect.item: namespace:id.');
    if(step.type==='netherPortal'&&step.compact!==undefined&&typeof step.compact!=='boolean')throw new TypeError('netherPortal.compact must be boolean.');
    if(step.type==='shelter'&&step.repairEntrance!==undefined&&typeof step.repairEntrance!=='boolean')throw new TypeError('shelter.repairEntrance must be boolean.');
    if (step.type === 'netherPortal' && step.origin) createNetherPortalBlueprint(step);
    if (step.type === 'netherPortal' && step.axis !== undefined && !['x', 'z'].includes(step.axis)) throw new Error("axis: x or z.");
    if (step.type === 'travel' && !['minecraft:overworld', 'minecraft:the_nether', 'minecraft:the_end'].includes(step.dimension)) throw new Error("Unknown dimension travel.dimension.");
  }
  return s;
}

/** A scenario is a reactor/controller, not a Minecraft client. The application owns both. */
export function createScenario({ scenario, catalog, taxonomy = createBlockTaxonomy(catalog), stations = {}, getBlock, explorationRadius = 24, resourceFactory, navigationFactory, strongholdSearch, dragonCombat, explorationPlanner,netherFactory,memory,isOutdoor,portalSurvey,portalTraveller,maxY=320,village,travelSupplies }) {
  const definition = validateScenario(scenario), completed = [], resources = new Map(), origins = new Map(), shelters=new Map(), visited = [], portals = new Map();
  const navigation=new Map(),nether=new Map();let activeNether=null;
  let activeVillage=null;
  let recoveryPortalUntil=0;
  const rejectedSites=new Set();
  let portalHeading;
  function rejectEmptySite(step,site,reason){
    rejectedSites.add(site.dimension+'/'+blockKey(site.origin)+'/'+site.axis);
    if(rejectedSites.size>32)rejectedSites.delete(rejectedSites.values().next().value);
    origins.delete(step.id);
    for(const key of navigation.keys())if(key.startsWith(step.id+':portal:'))navigation.delete(key);
    activeNavigation=null;
    return idle(reason);
  }
  function rememberShelter(id,origin,wood){
    if(!definition.steps.some(s=>s.id===id&&s.type==='shelter')||shelters.has(id)||
      typeof wood!=='string'||!/^[a-z][a-z_]{0,31}$/.test(wood)||
      !origin||!['x','y','z'].every(k=>Number.isInteger(origin[k])&&Math.abs(origin[k])<=30000000)){
      throw new Error('Invalid shelter checkpoint.');
    }
    const site={x:origin.x,y:origin.y,z:origin.z};
    const blueprint=createGroundShelterBlueprint({origin:site,material:`minecraft:${wood}_planks`,door:`minecraft:${wood}_door`});
    shelters.set(id,{blueprint,wood});
    return blueprint;
  }
  let homeAnchor=memory?.homeAnchor??null;
  const homeTrail=structuredClone(memory?.homeTrail||[]);
  if(!Array.isArray(homeTrail)||homeTrail.length>2048||homeTrail.some(p=>!p||!['x','y','z'].every(k=>Number.isInteger(p[k])&&Math.abs(p[k])<=30000000)))throw new Error('Invalid scenario home trail.');
  if(homeAnchor&&(!['x','y','z'].every(k=>Number.isInteger(homeAnchor[k])&&Math.abs(homeAnchor[k])<=30000000)))throw new Error('Invalid scenario home anchor.');
  let index = 0, activeResource = null, activeNavigation=null, state = { status: 'pending', current: definition.steps[0].id, completed: [], reason: "Waiting for observation." };
  if(memory){
    if(memory.schemaVersion!==1||JSON.stringify(memory.definition)!==JSON.stringify(definition)||!Array.isArray(memory.completed)||memory.completed.some((id,n)=>id!==definition.steps[n]?.id)||!Array.isArray(memory.portals)||memory.portals.length>128||memory.portals.some(b=>!['minecraft:overworld','minecraft:the_nether','minecraft:the_end'].includes(b.dimension)||!['minecraft:nether_portal','minecraft:end_portal'].includes(b.name)||!b.position||!['x','y','z'].every(k=>Number.isInteger(b.position[k])&&Math.abs(b.position[k])<=30000000)))throw new Error("Wrong scenario reference point or other scenario.");
    completed.push(...memory.completed);index=completed.length;
    if(memory.portalSites!==undefined){
      if(!Array.isArray(memory.portalSites)||memory.portalSites.length>definition.steps.length)throw new Error('Invalid portal sites.');
      for(const site of memory.portalSites){
        const step=definition.steps.find(s=>s.id===site?.id&&s.type==='netherPortal');
        if(!step||step.origin||origins.has(site.id)||!['x','z'].includes(site.axis)||step.axis&&step.axis!==site.axis||
           !['minecraft:overworld','minecraft:the_nether'].includes(site.dimension))throw new Error('Invalid portal site.');
        const {origin,axis}=createNetherPortalBlueprint({origin:site.origin,axis:site.axis});
        origins.set(site.id,{origin,axis,dimension:site.dimension});
      }
    }
    if(memory.shelters!==undefined){
      if(!Array.isArray(memory.shelters)||memory.shelters.length>definition.steps.length)throw new Error('Invalid shelter checkpoints.');
      for(const s of memory.shelters)rememberShelter(s?.id,s?.origin,s?.wood);
    }
    // A previous segment's dragon result is not a new server death observation.
    if(definition.steps[index-1]?.type==='dragon'){completed.pop();index--;}
    for(const b of memory.portals)portals.set(b.dimension+'/'+blockKey(b.position),jsonCopy(b));
    state={...state,current:definition.steps[index]?.id??null,completed:[...completed]};
  }
  const idle = reason => ({ action: null, reason: String(reason).slice(0, 500) });
  const act = (skill, args, reason, priority = 10) => ({ action: { skill, args }, reason, priority });
  const nameAt = p => { const b = getBlock?.(p); return b ? (typeof b.id === 'string' ? b.id : b.name?.includes(':') ? b.name : 'minecraft:' + b.name) : null; };
  const supply = (stepId, targets, o) => {
    const key = stepId + JSON.stringify(targets);
    if (!resources.has(key)) resources.set(key, resourceFactory ? resourceFactory(targets) : createResourceReactor({ catalog, taxonomy, targets, stations, exploration: getBlock ? { getBlock, radius: explorationRadius, mode: 'ores' } : undefined }));
    activeResource=resources.get(key);
    return resources.get(key).react(o);
  };
  const enough = (targets, inventory) => Object.entries(targets).every(([id, n]) => (id.startsWith('#') ? taxonomy.members(id.slice(1)).reduce((sum, item) => sum + (inventory[item] || 0), 0) : inventory[id] || 0) >= n);
  const explore = (o, mode = 'surface', toward) => {
    if (!getBlock || !o.self?.position) return idle("For research, connect getBlock(position).");
    const p = Object.fromEntries(['x', 'y', 'z'].map(k => [k, Math.floor(o.self.position[k])]));
    if (!visited.some(v => blockKey(v) === blockKey(p))) { visited.push(p); if (visited.length > 256) visited.shift(); }
    const args = { getBlock, position: p, visited, radius: explorationRadius, mode, ...(toward ? { candidateCost: q => Math.min(1000, Math.max(0, 32 + Math.hypot(q.x-toward.x,q.z-toward.z)-Math.hypot(p.x-toward.x,p.z-toward.z))) } : {}) };
    const route = explorationPlanner ? explorationPlanner.poll({ ...args, context: 'scenario:' + definition.steps[index]?.id }) : planExploration(args);
    return route.status === 'planned' ? act('navigate', route.target, route.reason) : idle(route.reason);
  };
  const collect = (item, o) => {
    const drop = o.drops?.find(d => d.item === item);
    return drop ? act('collect', { item, origin: drop.position, radius: 12, timeoutMs: 8000 }, `Select ${item} with confirmation of equipment.`, 100) : null;
  };
  const seekLoot = (item, mob, n, o) => {
    if ((o.inventory[item] || 0) >= n) return null;
    const pickup = collect(item, o); if (pickup) return pickup;
    const target = (o.entities || []).find(e => e.name === mob && e.kind !== 'player' && Math.hypot(e.position.x - o.self.position.x, e.position.y - o.self.position.y, e.position.z - o.self.position.z) <= 32);
    if (target) {
      if(Math.hypot(target.position.x-o.self.position.x,target.position.y-o.self.position.y,target.position.z-o.self.position.z)>2.8)return act('navigate',{...Object.fromEntries(['x','y','z'].map(k=>[k,Math.floor(target.position[k])])),range:1,bridge:false,sprintJump:false},`Approaching the Observed ${mob}.`,100);
      return act('combat', { entityId: target.id, maxDistance: 4, durationMs: 600 }, `Gathering ${item}: Fight the Witness ${mob}.`, 100);
    }
    return explore(o);
  };
  const reactStep = (step, o) => {
    if(step.type==='swim'){
      const p=o.self?.position,target={x:step.position.x+.5,y:step.position.y+.05,z:step.position.z+.5};
      if(!p)return idle("Navigation requires a observed position.");
      if(Math.hypot(p.x-target.x,p.y-target.y,p.z-target.z)<.55)return null;
      return act('swim',{position:step.position},"Pass the waterway OMVectorize Air Control.");
    }
    const inv = o.inventory || {}, blocks = o.world?.sampledBlocks || [];
    let foraging=false;
    if(portalSurvey&&step.type==='resources'&&step.targets['minecraft:obsidian']&&o.dimension==='minecraft:overworld'){
      portalSurvey.observe?.(o);
      const meal=travelSupplies?.react(o,{mealsOnly:true});
      if(meal?.action){activeVillage=travelSupplies;return meal;}
    }
    if(village&&(step.type==='stronghold'||step.type==='resources'&&(step.targets['minecraft:arrow']||step.targets['minecraft:bow']))){
      const allowSnow=step.type==='stronghold'&&!!portalSurvey&&definition.steps.some(s=>s.type==='dragon');
      if(step.type==='stronghold')portalSurvey?.observe?.(o);
      const stock=allowSnow?(travelSupplies?.stock?.(o)??travelStock(o)):null;
      const arrows=step.targets?.['minecraft:arrow']??(stock?Math.max(0,crystalReserve-stock.snow):128);
      const portal=allowSnow&&portalSurvey.exportMemory().portal;
      const stocking=!!portal;
      const kit=stocking&&travelSupplies?.departure?.(o,portal);
      if(kit?.ready)return portalSurvey.react(o,homeAnchor);
      const supplies=travelSupplies?.react(o,{arrows,stocking,allowSnow});
      if(supplies?.action){activeVillage=travelSupplies;return supplies;}
      const shop=stock&&crystalWeapon(stock)?null:village.react(o,{arrows,wantBow:true,
        replaceBow:!!stock&&!stock.bow&&inv['minecraft:bow']>0});
      if(shop?.action){activeVillage=village;return shop;}
      if(step.type==='resources'&&step.targets['minecraft:arrow']&&step.targets['minecraft:bow']){
        const search=travelSupplies?.roam?.(o,homeAnchor,{arrows});
        if(search?.action){activeVillage=travelSupplies;return search;}
      }
      if(kit&&Object.keys(kit.tools).length)return supply(step.id+':kit',kit.tools,o);
      foraging=!!kit&&!kit.ready;
    }
    if(step.type==='netherResources'){
      const prior=definition.steps.slice(0,index);
      const crossing=prior.findLast(s=>s.type==='travel');
      // Waiting cannot restore health below the natural regeneration
      // threshold. Keep the hunt open while reusing its own supply plan.
      if(o.self?.health>0&&o.self.health<=8&&o.self.food<18&&crossing?.dimension==='minecraft:the_nether'&&
          ['minecraft:overworld','minecraft:the_nether'].includes(o.dimension)){
        const ration=['cooked_beef','cooked_porkchop','cooked_mutton','cooked_chicken','cooked_salmon',
          'cooked_cod','bread','baked_potato','golden_carrot','apple','carrot'].map(id=>'minecraft:'+id);
        const food=ration.find(id=>inv[id]>0);
        if(food)return act('eat',{item:food},'Eat a carried ration to restore natural regeneration.',90);
        const stock=prior.findLast(s=>s.type==='resources'&&ration.some(id=>s.targets[id]>0));
        const back=definition.steps[index+1];
        if(stock&&back?.type==='travel'&&back.dimension==='minecraft:overworld'){
          if(o.dimension==='minecraft:the_nether'){
            // Remaining inside a portal refreshes its cooldown. First leave
            // the opening on a known pad, then allow time outside the field.
            const here=Object.fromEntries(['x','y','z'].map(k=>[k,Math.floor(o.self.position[k])]));
            if(nameAt(here)==='minecraft:nether_portal'){
              recoveryPortalUntil=Infinity;
              for(const dy of [0,-1])for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){
                const pad={x:here.x+dx,y:here.y+dy,z:here.z+dz};
                if(!isFullBlock(getBlock({...pad,y:pad.y-1}))||!isAir(getBlock(pad))||
                    !isAir(getBlock({...pad,y:pad.y+1}))||dy<0&&!isAir(getBlock({...pad,y:pad.y+2})))continue;
                return act('navigate',{...pad,range:0,bridge:false,excavate:false,maxDrop:1,sprintJump:false},
                  'Step off the portal onto verified ground before returning for supplies.');
              }
              return idle('No clear, supported waiting area beside the portal.');
            }
            if(recoveryPortalUntil===Infinity)recoveryPortalUntil=Date.now()+16000;
            if(Date.now()<recoveryPortalUntil)return idle('Waiting outside the portal for its cooldown.');
            return reactStep(back,o)??idle('Waiting for the return crossing.');
          }
          recoveryPortalUntil=0;
          const item=ration.find(id=>stock.targets[id]>0);
          return supply(step.id+':ration',{[item]:Math.min(2,stock.targets[item])},o)??idle('Waiting for fresh supplies.');
        }
      }
      if(o.dimension!=='minecraft:the_nether'){
        // Respawning can strand a running hunt in the Overworld. Repeat
        // only a crossing already authorized and completed by this mission.
        if(o.dimension==='minecraft:overworld'&&crossing?.dimension==='minecraft:the_nether'){
          if(o.self?.health<=8&&o.self.food>=18)return idle('Recover health before returning to the Nether.');
          return reactStep(crossing,o)??idle('Waiting for the Nether crossing to complete.');
        }
        return idle('Enter the Nether before gathering Nether resources.');
      }
      if(!netherFactory)return idle("Connect netherFactory Or use it createEndExpedition.");
      if(!nether.has(step.id))nether.set(step.id,netherFactory(step,memory?.nether?.[step.id]));
      activeNether=nether.get(step.id);const r=activeNether.react(o);
      return activeNether.snapshot().status==='completed'?null:r;
    }
    if(step.type==='navigate'){
      if(!navigationFactory)return idle("For phase navigate connect navigationFactory; createMinecraftAgent connects it automatically.");
      if(!navigation.has(step.id))navigation.set(step.id,navigationFactory(step));
      activeNavigation=navigation.get(step.id);
      return activeNavigation.react(o);
    }
    if (step.type === 'resources') {
      const owned={...inv};for(const item of Object.values(o.equipment||{}))if(item)owned[item.item]=(owned[item.item]||0)+item.count;
      return enough(step.targets, owned) ? null : supply(step.id, step.targets, o);
    }
    if(step.type==='shelter'){
      if(o.dimension!=='minecraft:overworld'||!getBlock)return idle("Building a house requires observed blocks of the conventional world.");
      if(homeAnchor&&navigationFactory&&o.self.position.y<homeAnchor.y-6&&!isOutdoor?.(o.self.position)){
        const waypoint=homeReturnWaypoint(homeTrail,o.self.position,homeAnchor,getBlock);let key=step.id+':return-home:'+blockKey(waypoint);
        if(!navigation.has(key))navigation.set(key,navigationFactory({id:key,type:'navigate',position:waypoint,range:0,bridge:false,excavate:homeTrail.length===0}));
        activeNavigation=navigation.get(key);
        if(homeTrail.length&&activeNavigation.snapshot?.().status==='blocked'){
          key+=':excavate';
          if(!navigation.has(key))navigation.set(key,navigationFactory({id:key,type:'navigate',position:waypoint,range:0,bridge:false,excavate:true}));
          activeNavigation=navigation.get(key);
        }
        const result=activeNavigation.react(o);
        if(result)return {...result,reason:'Return to the observed home area before constructing a shelter. '+(result.reason||'')};
      }
      let blueprint=shelters.get(step.id)?.blueprint;
      if(!blueprint){
        const site=findGroundShelterSite({near:o.self.position,getBlock});
        if(!site)return explore(o,'surface');
        const nearestLog=blocks.filter(b=>/_log$/.test(b.name)).sort((a,b)=>Math.hypot(a.position.x-o.self.position.x,a.position.z-o.self.position.z)-Math.hypot(b.position.x-o.self.position.x,b.position.z-o.self.position.z))[0]?.name;
        const heldWood=Object.entries(inv).filter(([id,n])=>n>0&&/_(?:log|planks)$/.test(id)).sort((a,b)=>b[1]-a[1])[0]?.[0];
        const wood=(heldWood||nearestLog||'minecraft:oak_log').replace(/^minecraft:/,'').replace(/_(?:log|planks)$/,'');
        blueprint=rememberShelter(step.id,site,wood);
      }
      const siteBlocks=Object.fromEntries([...blueprint.cells,...blueprint.air,...blueprint.dependent].map(p=>[blockKey(p),nameAt(p)]));
      const plan=planConstruction(blueprint,{blocks:siteBlocks,inventory:inv});
      if(plan.status==='completed')return null;
      if(plan.status==='blocked'){
        if(plan.conflicts?.length&&!blueprint.cells.some(p=>nameAt(p)===p.block)){shelters.delete(step.id);return idle("The site changed before the building started; Select a new free space.");}
        return idle(plan.reason);
      }
      if(plan.status==='needs-materials')return supply(step.id,Object.fromEntries(Object.entries(plan.shortages).map(([id,n])=>[id,(inv[id]||0)+n])),o);
      if(step.repairEntrance&&blueprint.cells.some(p=>nameAt(p)===p.block)){
        const {x,y,z}=blueprint.origin,landing={x:x+1,y,z:z-1};
        const floor={...landing,y:y-1},under=getBlock(floor),obstacle=nameAt(landing);
        const empty=p=>['minecraft:air','minecraft:cave_air','minecraft:void_air'].includes(nameAt(p));
        if(!empty({...landing,y:y+1})||(!isFullBlock(under)&&!empty(floor)))return idle('The doorstep is obstructed or unobserved.');
        const block=['minecraft:dirt','minecraft:cobblestone'].find(id=>inv[id]>0);
        if(empty(floor)&&!block)return idle('A dirt or cobblestone block is needed to support the doorstep.');
        if(obstacle==='minecraft:dirt'||obstacle==='minecraft:grass_block'){
          return act('dig',{...landing,block:obstacle,dropRequired:false},'Level exposed soil at the shelter entrance.');
        }
        if(!empty(landing))return idle('The entrance is occupied. Leave the obstruction intact.');
        if(empty(floor))return act('place',{...floor,block},'Support the step outside the door.');
      }
      // Build each corner while at least one of its adjoining faces is
      // exposed. Finishing both adjacent walls first can hide it completely.
      const first=plan.actions[0],base=blueprint.origin;
      const next=plan.actions.find(({args})=>args.y===first.args.y&&
        (args.x===base.x||args.x===base.x+blueprint.size.width-1)&&
        (args.z===base.z||args.z===base.z+blueprint.size.depth-1))||first;
      if(navigationFactory){
        // Keep the far wall in reach. Leave through the opening before placing
        // the door, so a closed door cannot lock the builder inside.
        const door=next.args.block.endsWith('_door'),{x,y,z}=blueprint.origin;
        const stance={x:x+1,y,z:z+(door?-1:2)};
        const key=step.id+':build:'+blockKey(stance);
        if(!navigation.has(key))navigation.set(key,navigationFactory({id:key,type:'navigate',position:stance,range:0,bridge:false,excavate:false}));
        activeNavigation=navigation.get(key);
        const decision=activeNavigation.react(o);
        if(decision&&(door||decision.action||activeNavigation.snapshot?.().status!=='blocked')){
          return {...decision,reason:door?'Step outside before fitting the front door.':'Build the shelter from inside the footprint.'};
        }
        activeNavigation=null;
      }
      return act(next.skill,next.args,"Build a house with a door and roof.");
    }
    if (step.type === 'collect') return inv[step.item] >= step.count ? null : collect(step.item, o) || idle(`There's no sign of him in the surveillance ${step.item}.`);
    if (step.type === 'eyes') return inv['minecraft:ender_eye'] >= step.count ? null : supply(step.id, { 'minecraft:ender_eye': step.count }, o);
    if (step.type === 'blazeRods') {
      if (inv['minecraft:blaze_rod'] >= step.count) return null;
      if (o.dimension !== 'minecraft:the_nether') return idle("To find the fritts first, go into Nether.");
      const evidence = fortressEvidence(o);
      if (!evidence.blazes.length && evidence.blocks.length) {
        const p = evidence.blocks[0].position;
        if (Math.hypot(p.x - o.self.position.x, p.z - o.self.position.z) > 8) return act('goto', { ...p, range: 4 }, "Examine observed blocks of possible fortress.");
      }
      return seekLoot('minecraft:blaze_rod', 'blaze', step.count, o);
    }
    if (step.type === 'enderPearls') return seekLoot('minecraft:ender_pearl', 'enderman', step.count, o);
    if (step.type === 'netherPortal') {
      if (!['minecraft:overworld', 'minecraft:the_nether'].includes(o.dimension)) return idle("A Nether portal requires the Overworld or the Nether.");
      let site=step.origin?step:origins.get(step.id);
      if(!site){
        if(!portalTraveller&&rejectedSites.size&&navigationFactory&&homeAnchor&&o.dimension==='minecraft:overworld'&&
           homeAnchor.y-o.self.position.y>8&&!isOutdoor?.(o.self.position)){
          const key=step.id+':portal-surface';
          if(!navigation.has(key))navigation.set(key,navigationFactory({id:key,type:'navigate',position:homeAnchor,range:3,bridge:false,excavate:true}));
          activeNavigation=navigation.get(key);
          const result=activeNavigation.react(o);
          if(result&&(result.action||activeNavigation.snapshot?.().status!=='blocked')){
            return {...result,reason:'Return toward the observed surface before choosing a portal site.'};
          }
          activeNavigation=null;
        }
        const found=findPortalSite({position:o.self?.position,getBlock,axis:step.axis,
          excluded:(origin,axis)=>rejectedSites.has(o.dimension+'/'+blockKey(origin)+'/'+axis)});
        if(!found&&portalTraveller&&getBlock&&o.self?.position&&o.dimension==='minecraft:overworld'){
          // A two-high tunnel can have walkable frontiers forever. Recheck
          // the footprint on every step of a climb, even above the old camp.
          const {x,y,z}=o.self.position,p={x:Math.floor(x),y:Math.floor(y),z:Math.floor(z)};
          if(!portalHeading){
            const dx=(homeAnchor?.x??p.x)-p.x,dz=(homeAnchor?.z??p.z)-p.z;
            const d=Math.hypot(dx,dz);
            portalHeading=d>8?{x:Math.round(32*dx/d),z:Math.round(32*dz/d)}:{x:32,z:0};
          }
          const {goal,vertical}=surfaceCourse(p,{x:p.x+portalHeading.x,y:p.y,z:p.z+portalHeading.z},getBlock,maxY);
          activeNavigation=portalTraveller;
          const move=portalTraveller.react(o,goal,{vertical,reason:vertical?
            'Climb out of the tunnel to find space for the portal.':'Look for a level portal foundation in new terrain.'});
          if(move?.action)return move;
          activeNavigation=null;
        }
        if(!found)return getBlock?explore(o,'surface'):idle('No observed portal site. Supply a block reader or a frame origin.');
        portalHeading=null;
        site={...found,dimension:o.dimension};
        origins.set(step.id,site);
      }
      if(site.dimension&&site.dimension!==o.dimension)return idle('The saved frame belongs to another dimension.');
      const b = createNetherPortalBlueprint({ origin: site.origin, axis: site.axis, compact: step.compact });
      const observed = Object.fromEntries([...b.cells, ...b.air].map(p => [blockKey(p), o.world?.blocks?.[blockKey(p)] ?? nameAt(p)]));
      const plan = planNetherPortal({ blueprint: b, blocks: observed, inventory: inv });
      // A night camp or another builder may have occupied an empty site
      // while we approached it. Preserve both the obstruction and any
      // started frame. Never infer an empty frame from unloaded blocks.
      if(!step.origin&&plan.conflicts?.length&&plan.unknown?.length===0&&
         b.cells.every(p=>observed[blockKey(p)]!==p.block)&&
         b.air.every(p=>observed[blockKey(p)]!=='minecraft:nether_portal')){
        return rejectEmptySite(step,site,'The unused portal site is now occupied. Look for another opening.');
      }
      if (plan.status === 'completed') {
        const position=plan.entrance;
        portals.set(o.dimension+'/'+blockKey(position),{dimension:o.dimension,name:'minecraft:nether_portal',position});
        while(portals.size>128)portals.delete(portals.keys().next().value);
        return null;
      }
      if (plan.status === 'needs-materials') return supply(step.id, Object.fromEntries(Object.entries(plan.shortages).map(([id, n]) => [id, (inv[id] || 0) + n])), o);
      if(!step.origin&&plan.actions[0]?.skill==='place'&&navigationFactory&&getBlock){
        const p=o.self.position,stance=portalWorkPosition(site,p,getBlock);
        if(stance&&(Math.floor(p.y)!==stance.y||Math.hypot(p.x-stance.x-.5,p.z-stance.z-.5)>2)){
          // A clear frame may be in a disconnected chamber. Walk first.
          // Only the protected route planner may open a tunnel if necessary.
          for(const excavate of [false,true]){
            const key=step.id+':portal:'+blockKey(stance)+':'+excavate;
            if(!navigation.has(key))navigation.set(key,navigationFactory({id:key,type:'navigate',position:stance,range:0,bridge:false,excavate}));
            activeNavigation=navigation.get(key);
            const result=activeNavigation.react(o);
            if(!result){activeNavigation=null;break;}
            if(!result.action&&activeNavigation.snapshot?.().status==='blocked'){
              if(!excavate)continue;
              if(b.cells.every(p=>['minecraft:air','minecraft:cave_air','minecraft:void_air'].includes(observed[blockKey(p)]))){
                return rejectEmptySite(step,site,'This empty portal site is unreachable. Look for another opening.');
              }
            }
            return {...result,reason:excavate?'Open a supported route to the portal work area.':'Walk to the portal work area.'};
          }
        }
      }
      return plan.actions.length ? act(plan.actions[0].skill, plan.actions[0].args, "Build the Nether portal and verify its interior.") : idle(plan.reason);
    }
    if (step.type === 'travel') {
      const afterDragon = definition.steps[index - 1]?.type === 'dragon' && step.dimension === 'minecraft:overworld';
      if (afterDragon && !(o.endgame?.dragonDeath?.confirmed && o.endgame.dragonDeath.ownDamageConfirmed)) return idle('Waiting for evidence of our dragon victory.');
      if (o.dimension === step.dimension) {
        if (afterDragon && !confirmedReturn(o.endgame)) return idle('No confirmed exit through the End fountain.');
        return null;
      }
      if(portalSurvey&&definition.steps[index]===step&&o.dimension==='minecraft:overworld'&&
          step.dimension==='minecraft:the_nether'&&definition.steps[index+1]?.type==='netherResources'){
        const meal=travelSupplies?.react(o,{mealsOnly:true,stocking:true});
        if(meal?.action){activeVillage=travelSupplies;return meal;}
      }
      const exiting = o.dimension === 'minecraft:the_end' && step.dimension === 'minecraft:overworld';
      const drop=step.dimension==='minecraft:the_end'&&portalSurvey?.ready(o);
      if(drop)return act('enterPortal',{...drop,dimension:step.dimension},'Step into the confirmed center of the active End portal.');
      const expected = exiting || step.dimension === 'minecraft:the_end' ? 'minecraft:end_portal' : 'minecraft:nether_portal';
      const distanceTo = b => Math.hypot(b.position.x-o.self.position.x,b.position.y-o.self.position.y,b.position.z-o.self.position.z);
      const portal = blocks.filter(b => b.name === expected && (!getBlock?.(b.position) || nameAt(b.position) === expected))
        .sort((a,b)=>distanceTo(a)-distanceTo(b))[0];
      const enter = (p,reason) => {
        if(navigationFactory&&expected==='minecraft:nether_portal'&&getBlock&&nameAt(p)===expected){
          // Follow bounded segments to the sill. Hand the final jump to
          // enterPortal only after confirming the active frame up close.
          const entry={...p};
          for(let i=0;i<21&&nameAt({...entry,y:entry.y-1})===expected;i++)entry.y--;
          const here=o.self.position;
          if(Math.hypot(entry.x-here.x,entry.z-here.z)>5||Math.abs(entry.y-here.y)>2){
            if(portalTraveller&&o.dimension==='minecraft:overworld'&&Math.hypot(entry.x-here.x,entry.z-here.z)>28){
              activeNavigation=portalTraveller;
              const segment=portalTraveller.react(o,entry,{reason:'Follow short surface segments to the observed portal.'});
              if(segment?.action)return segment;
              activeNavigation=null;
            }
            const site=[...origins.values()].find(s=>s.dimension===o.dimension&&s.origin.y+1===entry.y&&
              [1,2].some(i=>s.origin.x+(s.axis==='x'?i:0)===entry.x&&s.origin.z+(s.axis==='z'?i:0)===entry.z));
            const pad=site&&portalWorkPosition(site,here,getBlock);
            const target=pad||entry;
            // Only a previously selected build site may reuse the protected
            // excavation fallback used during construction. Never dig toward
            // an arbitrary sampled portal or an unconfirmed coordinate.
            for(const excavate of pad?[false,true]:[false]){
              const key=step.id+':approach:'+blockKey(target)+':'+excavate;
              if(!navigation.has(key)){
                for(const k of navigation.keys())if(k.startsWith(step.id+':approach:')&&k.endsWith(':'+excavate))navigation.delete(k);
                navigation.set(key,navigationFactory({id:key,type:'navigate',position:target,range:pad?0:2,bridge:false,excavate}));
              }
              activeNavigation=navigation.get(key);
              const move=activeNavigation.react(o);
              if(!move){activeNavigation=null;break;}
              if(!move.action&&activeNavigation.snapshot?.().status==='blocked'&&!excavate&&pad)continue;
              return {...move,reason:move.action?'Follow a verified segment toward the active portal.':move.reason};
            }
          }
        }
        return act('enterPortal',{...p,dimension:step.dimension},reason);
      };
      if (portal) return enter(portal.position,"Enter confirmed active portal.");
      const remembered = [...portals.values()].filter(b => b.dimension === o.dimension && b.name === expected).sort((a,b)=>Math.hypot(a.position.x-o.self.position.x,a.position.z-o.self.position.z)-Math.hypot(b.position.x-o.self.position.x,b.position.z-o.self.position.z))[0];
      if (remembered) {
        const p=remembered.position, actual=getBlock?.(p);
        if(expected==='minecraft:nether_portal'&&actual&&nameAt(p)!==expected){
          const frame=observedNetherPortalFrame({interior:p,getBlock});
          if(frame&&(inv['minecraft:flint_and_steel']||0)>0)return act('ignitePortal',{origin:frame.origin,axis:frame.axis,...(frame.compact?{compact:true}:{})},"Relight the entire back-up frame view.");
          if(Math.hypot(p.x-o.self.position.x,p.y-o.self.position.y,p.z-o.self.position.z)<8)return idle("The reverse portal has been destroyed or destroyed; A whole frame and a light is required for recovery.");
        }
        // Never enter an old coordinate without confirming the current block.
        if (actual && nameAt(p) === expected && Math.hypot(p.x-o.self.position.x,p.y-o.self.position.y,p.z-o.self.position.z)<=96) return enter(p,"Return to previously observed and retested portal.");
        if(portalTraveller&&expected==='minecraft:nether_portal'&&o.dimension==='minecraft:overworld'&&
          (!actual||nameAt(p)===expected)&&distanceTo(remembered)>32){
          activeNavigation=portalTraveller;
          const route=portalTraveller.react(o,p,{reason:'Retrace the surface route to the remembered portal before rechecking its frame.'});
          if(route?.action)return route;
          activeNavigation=null;
        }
        return explore(o,'surface',p);
      }
      if (exiting && Math.hypot(o.self.position.x, o.self.position.z) > 10) {
        return act('navigate', {x:0, y:Math.floor(o.self.position.y), z:0, range:8, bridge:false}, 'Approach the central island fountain and look for active portal blocks.');
      }
      return idle(`No matching resource in observed terrain ${expected}.`);
    }
    if (step.type === 'stronghold') {
      if (o.dimension !== 'minecraft:overworld') return idle("Searching for the Fort overworld.");
      if (portalSurvey) return portalSurvey.react(o,homeAnchor,{foraging});
      if (blocks.some(b => b.name === 'minecraft:end_portal_frame')) return null;
      const flights = o.endgame?.eyes || [], recent = flights.slice(-4), last = flights.at(-1), here = o.self.position;
      if (!last || Math.hypot(here.x - last.launched.x, here.z - last.launched.z) >= 48) {
        if (!(inv['minecraft:ender_eye'] > 0)) return idle("For the next direction measurement, you need Ender's eye.");
        return act('throwEye', {}, "Watching Your own Eye.");
      }
      const estimate = triangulateEyes(recent);
      if (estimate.status === 'estimated' && Math.hypot(here.x - estimate.position.x, here.z - estimate.position.z) < 24) return strongholdSearch?.(o,estimate.position) || explore(o, 'ores');
      const dx = last.end.x - last.origin.x, dz = last.end.z - last.origin.z, length = Math.hypot(dx, dz);
      if (length < 2) return explore(o, 'ores');
      const direction = estimate.status === 'estimated' ? { x: estimate.position.x - here.x, z: estimate.position.z - here.z } : { x: dx / length * 48 - dz / length * 32, z: dz / length * 48 + dx / length * 32 };
      const d = Math.hypot(direction.x, direction.z), scale = Math.min(48, d) / d;
      const x = Math.floor(here.x + direction.x * scale), z = Math.floor(here.z + direction.z * scale);
      if (!getBlock) return idle("You need to find a passage to the fortress getBlock.");
      for (let dy = 4; dy >= -8; dy--) {
        const p = { x, y: Math.floor(here.y) + dy, z };
        if (['minecraft:air', 'minecraft:cave_air'].includes(nameAt(p)) && ['minecraft:air', 'minecraft:cave_air'].includes(nameAt({ ...p, y: p.y + 1 })) && getBlock({ ...p, y: p.y - 1 })?.boundingBox === 'block') return act('goto', { ...p, range: 2 }, "Move in the measured direction and spread the points of the drop.");
      }
      return explore(o, 'ores');
    }
    if (step.type === 'endPortal') {
      if (portalSurvey?.ready(o)) return null;
      if (blocks.some(b => b.name === 'minecraft:end_portal')) return null;
      const frame = blocks.find(b => b.name === 'minecraft:end_portal_frame' && b.properties?.eye === false);
      if (!frame) return idle("Need a visible empty frame of existing End-portal.");
      if (!(inv['minecraft:ender_eye'] > 0)) return idle("Ended up Ender's eyes.");
      return act('fillEndFrame', frame.position, "Fill in the frame and wait for server confirmation.");
    }
    if (step.type === 'dragon') {
      const entry=definition.steps[index-1];
      if(o.dimension==='minecraft:overworld'&&!o.endgame?.dragonDeath?.confirmed&&
         entry?.type==='travel'&&entry.dimension==='minecraft:the_end'&&portalSurvey?.recover){
        if(portalSurvey.ready(o))return reactStep(entry,o);
        return portalSurvey.recover(o);
      }
      if (dragonCombat) return dragonCombat.react(o);
      const decision = dragonDecision(o);
      if (decision.mode === 'completed') return null;
      if (decision.mode === 'evade') return decision.target ? act('evade', { from: decision.target }, decision.reason, 950) : idle(decision.reason);
      if (['crystal', 'dragon'].includes(decision.mode)) {
        if (!inv['minecraft:bow'] || !inv['minecraft:arrow']) return idle("You need bow and arrows to fight.");
        return act('shoot', { entityId: decision.entityId }, decision.reason, 100);
      }
      if (decision.mode === 'perch') return act('wait', { durationMs: 500 }, "Dragon is perching: Keep your distance and wait for the takeoff.", 100);
      return decision.mode === 'search' ? explore(o) : idle(decision.reason);
    }
  };
  const reactor = { id: 'overmind:scenario', apiVersion: 1, react(o) {
    activeResource=null;activeNavigation=null;activeNether=null;activeVillage=null;
    if(!homeAnchor&&index===0&&o.dimension==='minecraft:overworld'&&o.self?.position&&['x','y','z'].every(k=>Number.isFinite(o.self.position[k])))homeAnchor=Object.fromEntries(['x','y','z'].map(k=>[k,Math.floor(o.self.position[k])]));
    if(o.dimension==='minecraft:overworld'&&o.self?.position&&index<=definition.steps.findIndex(s=>s.type==='shelter')&&definition.steps[index]?.type!=='shelter')recordHomeTrail(homeTrail,o.self.position);
    for (const [key,portal] of portals) if(portal.name==='minecraft:end_portal'&&portal.dimension===o.dimension && getBlock?.(portal.position) && nameAt(portal.position)!==portal.name) portals.delete(key);
    for (const b of o.world?.sampledBlocks || []) if (['minecraft:nether_portal','minecraft:end_portal'].includes(b.name)) {
      const key=o.dimension+'/'+blockKey(b.position);portals.delete(key);portals.set(key,{dimension:o.dimension,name:b.name,position:{...b.position}});
    }
    while(portals.size>128)portals.delete(portals.keys().next().value);
    while (index < definition.steps.length) {
      const step = definition.steps[index], response = reactStep(step, o);
      if (response) { state = { status: response.action ? 'running' : 'blocked', current: step.id, completed: [...completed], reason: response.reason }; return response; }
      completed.push(step.id); index++;
    }
    state = { status: 'completed', current: null, completed: [...completed], reason: "All scenario conditions confirmed by observations." }; return idle(state.reason);
  } };
  return { reactor, snapshot: () => jsonCopy(state), definition: () => jsonCopy(definition),
    exportMemory:()=>jsonCopy({schemaVersion:1,definition,completed,homeAnchor,homeTrail,
      ...(portalSurvey?{survey:portalSurvey.exportMemory()}:{}),
      shelters:[...shelters].map(([id,{blueprint,wood}])=>({id,origin:blueprint.origin,wood})),
      portalSites:[...origins].map(([id,site])=>({id,...site})),
      portals:[...portals.values()],nether:{...memory?.nether,...Object.fromEntries([...nether].map(([id,r])=>[id,r.exportMemory()]))}}),
    restart(){index=0;completed.length=0;resources.clear();navigation.clear();nether.clear();activeResource=null;activeNavigation=null;activeNether=null;state={status:'pending',current:definition.steps[0].id,completed:[],reason:"Rechecking of stock after loss of equipment."};},
    recordResult(event,action) { if(activeVillage)return activeVillage.recordResult(event,action);activeResource?.recordResult?.(event,action);activeNavigation?.recordResult?.(event,action);activeNether?.recordResult?.(event,action);if(definition.steps[index]?.type==='stronghold')portalSurvey?.recordResult?.(event,action);if(definition.steps[index]?.type==='dragon')dragonCombat?.recordResult?.(event,action); } };
}
