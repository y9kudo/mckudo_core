import {isTransientFailure} from './transient-failure.js';
import { catalogFromMinecraftData, resourceId } from './catalog.js';
import { createBlockTaxonomy, resourceSources } from './taxonomy.js';
import { planExploration } from './exploration.js';
import { isAir, isFullBlock, isHazard } from './navigation.js';
import { itemValue } from './item-value.js';
import {traceVisibility} from '../packages/omconnect/src/visibility.js';
import {fluidAt} from '../packages/omconnect/src/environment.js';
import {JAVA_RELEASE_PROTOCOLS} from '../packages/omconnect/src/java-route.js';
import { smeltingRecipe, fuelItems } from '../packages/omconnect/src/crafting.js';
import { blockEvidenceValue } from '../packages/omconnect/src/failures.js';
import {piglinAngerRisk} from '../packages/omconnect/src/bartering.js';
import {clearanceCost,remainingDurability} from '../packages/omconnect/src/equipment.js';
import {bridgeMaterials,isRouteTerrain} from '../packages/omconnect/src/movement.js';
import {createSafeTrail,planSafeAscent} from '../packages/omconnect/src/ascent.js';
import {planTerrainAdvance} from './terrain-advance.js';
import {planVeinAccess} from './vein-access.js';
import {createLavaScout} from './lava-scout.js';
import {createTerrainTraveller,surfaceCourse} from './terrain-traveller.js';
import {planResourcePillar,constructionSoil} from './elevated-access.js';
import {planCanopyExit} from './canopy-exit.js';
import {hasOpenSky} from './home-route.js';

const key = p => `${Math.floor(p.x)},${Math.floor(p.y)},${Math.floor(p.z)}`;
const floor = p => ({ x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z) });
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const rid = resourceId;
const count = (o, item) => (o.inventory?.[rid(item)] || 0)+Object.values(o.equipment||{}).filter(i=>i?.item===rid(item)).reduce((n,i)=>n+i.count,0);
const finitePoint = p => p && ['x', 'y', 'z'].every(k => Number.isFinite(p[k]));
const pickaxes = ['wooden_pickaxe', 'stone_pickaxe', 'iron_pickaxe', 'diamond_pickaxe', 'netherite_pickaxe'];
const basicStages = ['crafting_table', 'wooden_pickaxe', 'stone_pickaxe', 'furnace', 'iron_pickaxe'];
export const diamondSetTargets = () => Object.fromEntries(['helmet', 'chestplate', 'leggings', 'boots', 'pickaxe', 'sword', 'axe'].map(n => [rid('diamond_' + n), 1]));
export const diamondSetCondition = () => ({ all: Object.entries(diamondSetTargets()).map(([item, n]) => ({any:[{ fact: '/inventory/' + item, gte: n },...['head','chest','legs','feet'].map(slot=>({fact:'/equipment/'+slot+'/item',eq:item}))]})) });

function attachResults(reactor, core) {
  let current = null;
  const start = decision => { current = decision.id === reactor.id ? decision.action : null; };
  const finish = event => { if (event.rule === reactor.id && current) reactor.recordResult(event, current); current = null; };
  core.on('action:start', start); core.on('action:finish', finish);
  return () => { core.off('action:start', start); core.off('action:finish', finish); };
}

/** Opportunistic collection is independent of goals and receives a fresh item position every tick. */
export function createLootReactor({ radius = 24, priority = 80, retryMs = 5000, clock = Date.now, targets = {}, stockLimits = {}, peer } = {}) {
  if (!Number.isFinite(radius) || radius < 1 || radius > 64 || !Number.isInteger(priority) || priority < -1000 || priority > 989 || !Number.isInteger(retryMs) || retryMs < 100 || !stockLimits || typeof stockLimits!=='object' || Array.isArray(stockLimits) || Object.entries(stockLimits).some(([id,n])=>!/^minecraft:[a-z0-9_]+$/.test(id)||!Number.isInteger(n)||n<0||n>4096)) throw new Error("Wrong selection policy.");
  const blocked = new Map(); let selected = null, observation,failedStreak=0,yieldUntil=0;
  const reactor = { id: 'overmind:loot', apiVersion: 1, failureScope: 'action',
    react(o) {
      observation=o;
      selected = null;
      if (!o.self?.position || o.self.health === 0 || o.self.freeInventorySlots === 0) return { action: null, reason: "Selection is not available now." };
      const now = clock(),present=new Map((o.drops||[]).map(d=>[String(d.id),d]));
      for(const [id,failure] of blocked){
        const drop=present.get(id);
        if(failure.dimension!==o.dimension||distance(failure.from,o.self.position)>=3||now>failure.until+120000||drop&&(!finitePoint(drop.position)||distance(failure.origin,drop.position)>=1)){blocked.delete(id);yieldUntil=0;}
      }
      if(now<yieldUntil)return {action:null,reason:"Unaccessible lute postponed: Continue with the core task."};
      const fighting=o.dimension==='minecraft:the_end'&&!o.endgame?.dragonDeath?.confirmed&&
        o.entities?.some(e=>e.name==='ender_dragon'&&e.health!==0);
      const drops = (o.drops || []).filter(d => finitePoint(d.position) && typeof (d.item || d.name) === 'string' && (blocked.get(String(d.id))?.until||0)<=now)
        .map(d => ({ ...d, item: rid(d.item || d.name), distance: distance(d.position, o.self.position) }))
        // Dragon knockback can leave a trail of Enderman drops through
        // the breath pool. Keep the clear flank while injured.
        .filter(d=>!fighting||o.self.health>12||!/^minecraft:(?:ender_pearl|feather|gravel|cobblestone|dirt|end_stone|bone|[a-z_]+_wool|[a-z_]+_sapling|coal|spider_eye|granite|diorite|andesite|cobbled_deepslate)$/.test(d.item))
        .filter(d=>{
          if(!peer)return true;
          const claims=peer.snapshot().claims.filter(c=>!c.release&&c.resource.startsWith(`block/${o.dimension}/`)).map(c=>{const [x,y,z]=c.resource.split('/').slice(-3).map(Number);return {...c,d:distance(d.position,{x:x+.5,y:y+.5,z:z+.5})};}).filter(c=>c.d<2).sort((a,b)=>a.d-b.d);
          const owner=claims[0]&&peer.owner(claims[0].resource);return !owner||owner===peer.id;
        })
        .filter(d => d.distance <= radius && (o.inventory[d.item]||0)<(stockLimits[d.item]??Infinity)).sort((a, b) => b.count * itemValue(b.item, { inventory: o.inventory, targets }) / (1 + b.distance) - a.count * itemValue(a.item, { inventory: o.inventory, targets }) / (1 + a.distance));
      const drop = drops[0]; if (!drop) return { action: null, reason: "No visible lute." };
      selected = String(drop.id);
      return { priority, action: { skill: 'collect', args: { item: drop.item, entityId:String(drop.id), beforeCount: count(o, drop.item), origin: drop.position, timeoutMs: 6000 } }, reason: `Select the fallen one ${drop.item}.` };
    },
    recordResult(result, action) {
      const id=String(action?.args?.entityId??selected??'');if(!id)return;
      if(result.outcome==='success'){blocked.delete(id);failedStreak=0;yieldUntil=0;return;}
      const origin=action?.args?.origin||observation?.drops?.find(d=>String(d.id)===id)?.position;
      if(result.outcome==='failure'&&finitePoint(origin)&&finitePoint(observation?.self?.position)){
        failedStreak++;if(failedStreak>=2)yieldUntil=clock()+Math.min(30000,retryMs*2**Math.min(3,failedStreak-1));
        const attempts=(blocked.get(id)?.attempts||0)+1;
        blocked.set(id,{attempts,until:clock()+Math.min(120000,retryMs*2**Math.min(8,attempts-1)),origin:{...origin},from:{...observation.self.position},dimension:observation.dimension});
        while(blocked.size>256)blocked.delete(blocked.keys().next().value);
      }
    },
    attach(core) { return attachResults(reactor, core); }
  }; return reactor;
}

/** Stateful, bounded next-action policy. Inventory is always authoritative; plans never complete goals. */
export function createSurvivalReactor({ client, peer, spatial, explorationPlanner, actionEvidence, catalog = client?.registry && catalogFromMinecraftData(client.registry,{recipeBook:client.recipeBook}), target = 'diamond_set', targets,
  priority = 5, exploration = true, digStaircase = true, preservePickaxeTier = 2, maxSmeltBatch = 2, coolLava=false, maxMemory = 2048, maxRecipeNodes = 2000, clock = Date.now } = {}) {
  if (!catalog || typeof catalog.recipes !== 'function') throw new Error("Survival needs a recipe catalogue.");
  if(actionEvidence && (typeof actionEvidence.record!=='function'||typeof actionEvidence.assess!=='function'))throw new Error("actionEvidence: memory with record/assess.");
  if(preservePickaxeTier!==false&&(!Number.isInteger(preservePickaxeTier)||preservePickaxeTier<1||preservePickaxeTier>4))throw new Error("preservePickaxeTier: false or 1–4.");
  if(![1,2,3].includes(maxSmeltBatch))throw new Error('maxSmeltBatch must be 1, 2 or 3.');
  if(typeof coolLava!=='boolean')throw new TypeError('coolLava must be a boolean.');
  if (!['diamond_set', 'iron_pickaxe', 'stone_tools', 'wood'].includes(target) || !Number.isInteger(priority) || priority < -1000 || priority > 989 || !Number.isInteger(maxMemory) || maxMemory < 32 || maxMemory > 8192 || !Number.isInteger(maxRecipeNodes) || maxRecipeNodes < 32 || maxRecipeNodes > 20000) throw new Error("Uncorrect Survival Parameters.");
  const taxonomy = createBlockTaxonomy(catalog);
  let cavePlanner=null;
  // Match the executor's usable-tool rule, not just the existence of a worn stack.
  // A fresh tool is crafted even if the inventory still contains its unusable predecessor.
  const countCache=new Map(),recipeCache=new Map(),blockCache=new Map();
  const count=(o,item)=>{
    const id=rid(item);
    if(countCache.has(id))return countCache.get(id);
    const total=(o.inventory?.[id]||0)+Object.values(o.equipment||{}).filter(i=>i?.item===id).reduce((n,i)=>n+i.count,0);
    const usable=client?.inventory?.items&&client.registry&&/_(pickaxe|axe|shovel|hoe|sword)$/.test(id)?Math.max(0,total-client.inventory.items().filter(i=>rid(i.name)===id&&remainingDurability(i,client.registry)<=1).reduce((n,i)=>n+i.count,0)):total;
    countCache.set(id,usable);return usable;
  };
  const requested = Object.fromEntries(Object.entries(targets ?? (target === 'diamond_set' ? diamondSetTargets() : target === 'iron_pickaxe' ? { iron_pickaxe: 1 } : target === 'stone_tools' ? { stone_pickaxe: 1, furnace: 1 } : { crafting_table: 1 })).map(([item, n]) => [item.startsWith('#')?item:rid(item), n]));
  if (!Object.keys(requested).length || Object.keys(requested).length > 64 || Object.entries(requested).some(([item, n]) => !(item.startsWith('#')?taxonomy.members(item.slice(1)).some(id=>catalog.item(id)):catalog.item(item)) || !Number.isInteger(n) || n < 1 || n > 4096)) throw new Error("Objectives: existing items/#classes and number 1–4096.");
  const classes=Object.entries(requested).filter(([id])=>id.startsWith('#')),explicit=Object.fromEntries(Object.entries(requested).filter(([id])=>!id.startsWith('#')));
  let goal={...explicit};
  const serverProtocol = JAVA_RELEASE_PROTOCOLS[client?.route?.version??client?.options?.version] ?? client?.registry?.version?.version;
  const legacyOres=serverProtocol<755;
  const allSources = resourceSources(catalog, { taxonomy, availableBlocks: catalog.blocks().map(b => b.id), legacyOres });
  const sourcesByItem = new Map();
  const recipesFor=item=>{if(!recipeCache.has(item))recipeCache.set(item,catalog.recipesFor(item).filter(r=>r.executable&&r.type.startsWith('minecraft:crafting_')));return recipeCache.get(item);};
  const furnaceRecipe = item => {
    if(legacyOres && [rid('iron_ingot'),rid('gold_ingot')].includes(item))return {inputs:[item.slice(10).replace('_ingot','_ore')]};
    return client?.registry ? smeltingRecipe(client.registry,item) : item === rid('iron_ingot') ? { inputs:['raw_iron','iron_ore','deepslate_iron_ore'] } : null;
  };
  const mobSources={string:['spider','cave_spider'],feather:['chicken'],beef:['cow'],porkchop:['pig'],mutton:['sheep'],chicken:['chicken'],leather:['cow'],bone:['skeleton'],ender_pearl:['enderman'],blaze_rod:['blaze']};
  for (const s of allSources) { if (!sourcesByItem.has(s.item)) sourcesByItem.set(s.item, []); sourcesByItem.get(s.item).push(s); }
  // Gravel's ordinary drop is probabilistic; success still requires inventory observation.
  if(catalog.block('minecraft:gravel')&&catalog.item('minecraft:flint'))sourcesByItem.set('minecraft:flint',[{item:'minecraft:flint',block:'minecraft:gravel',tools:[]}]);
  const memory = new Map(), failures = new Map(), unreachable = new Map(), unreachableRoutes = new Map(), visited = [], milestones = new Set();
  const recentLandings=new Map();
  const sealedObsidian=new Map();
  let scouting=null,scoutGoal=null,scoutAction=null;
  const cooling=coolLava&&client?.world?createLavaScout({client,clock}):null;
  let coolingAction=null,bucketPlan=null,retryBucketAt=0;
  const retrace=position=>(recentLandings.get(key(floor(position)))??0)>clock();
  let dimension, pendingStep = null, heading = null, selected = null, o, evaluations, estimates, claim = null, trace = [], elevation=null;
  const releaseClaim = () => { if(claim){peer?.release(claim);claim=null;} };
  let state = { status: 'waiting', stage: basicStages[0], reason: "Waiting for observation.", targets: goal, completed: [], knownResources: 0, lastFailure: null };
  const getBlock = p => {const id=key(p);if(!blockCache.has(id))blockCache.set(id,client?.world?.blockAt(p)??null);return blockCache.get(id);};
  const trail = createSafeTrail(getBlock), deadEnds = new Map();
  let pendingRetreat=null;
  const occupied = p => (o.entities||[]).some(e=>e.kind==='player' && e.gameMode!==3 &&
    String(e.id)!==String(client?.state?.entityId) && e.position &&
    Math.abs(e.position.y-p.y)<1.8 && Math.hypot(e.position.x-p.x-.5,e.position.z-p.z-.5)<.8);
  const actionKey = action => action.skill + ':' + JSON.stringify(action.args);
  const routeStamp=(...points)=>points.flatMap(p=>{
    const cells=[];for(let dx=-1;dx<=1;dx++)for(let dz=-1;dz<=1;dz++)for(let dy=-1;dy<=2;dy++){
      const b=getBlock({x:p.x+dx,y:p.y+dy,z:p.z+dz});cells.push(b?.stateId??b?.name??null);
    }return cells;
  }).join('|');
  const evidenceChecks = new Map();
  const evidenceAgent = client?.options?.username || 'local';
  const readFact = (fact, action) => {
    const position=client?.state?.position || o.self.position;
    if(fact==='position')return key(position);
    if(fact==='navigationMode')return client?.state?.gameMode==='creative'&&client.state.allowFlying&&action.args?.creativeFlight!==false&&action.args?.excavate!==true&&Math.hypot(action.args?.x-position.x,action.args?.z-position.z)>3?'creative-flight':'ground';
    return fact.startsWith('block:') ? blockEvidenceValue(getBlock(Object.fromEntries(fact.slice(6).split(',').map((n,i)=>[['x','y','z'][i],Number(n)])))) : null;
  };
  const blocked = action => {
    const id=actionKey(action);
    if(actionEvidence && !evidenceChecks.has(id)){
      const assessment=actionEvidence.assess({agentId:evidenceAgent,dimension:o.dimension,action,readFact:fact=>readFact(fact,action)});
      evidenceChecks.set(id,assessment);
      if(!assessment.blocked&&assessment.changedFacts?.length)failures.delete(id);
    }
    return evidenceChecks.get(id)?.blocked || unreachableRoutes.has(id) || (failures.get(id)?.until || 0) > clock();
  };
  const learnedCosts=new Map();
  const learnedCost = action => {
    if (!client?.planningPolicy) return 0;
    const id = actionKey(action);
    if (!learnedCosts.has(id)) {
      let cost = 0;
      try {
        const estimate = client.planningPolicy.assess(o, action);
        if (estimate?.trained !== false && (estimate?.uncertainty ?? 0) < .75 && Number.isFinite(estimate.cost)) {
          cost = Math.min(64, Math.max(0, estimate.cost));
        }
      } catch { /* Optional estimates must not disable the deterministic policy. */ }
      learnedCosts.set(id, cost);
    }
    return learnedCosts.get(id);
  };
  const response = (skill, args, reason) => ({ priority, action: { skill, args:preservePickaxeTier!==false&&['dig','navigate'].includes(skill)?{...args,preservePickaxeTier}:args }, reason });
  // A station in a different vertical part of a cave is an observation, not
  // proof that a craft can use it. Finish the approach or prepare a local one.
  const failedStations = new Map();
  const stationInRange = b => distance(b.position,o.self.position) <= 32 && Math.abs(b.position.y-o.self.position.y) <= 4;
  const station = (item,radius=32) => (o.world?.sampledBlocks || []).some(b => {
    if (b.name !== item || !stationInRange(b) || distance(b.position,o.self.position)>radius) return false;
    const id = item + '/' + key(b.position), failure = failedStations.get(id);
    if (!failure) return true;
    if (clock() < failure.until && distance(failure.from,o.self.position) < 6) return false;
    failedStations.delete(id);
    return true;
  });
  const hasPickaxe = min => pickaxes.slice(min).some(n => count(o, n));
  // The executor may select another equivalent recipe. Track the requested
  // output across recipe ids, independent of unrelated pickups and clock ticks.
  const craftAttempts = new Map();
  let proposedCraft;
  const craftContext = item => {
    const recipes=recipesFor(item);
    const inputs=new Set(recipes.flatMap(r=>r.ingredients.flatMap(g=>g.choices)));
    const stations=new Set(recipes.map(r=>r.station).filter(Boolean));
    const nearby=(o.world?.sampledBlocks||[]).filter(b=>stations.has(b.name)&&stationInRange(b))
      .map(b=>b.name+'/'+key(b.position)).sort();
    return {owned:count(o,item),inputs:[...inputs].map(id=>count(o,id)),stations:nearby.join('|'),full:o.self.freeInventorySlots===0};
  };
  function refreshCraftAttempts() {
    for (const [item,attempt] of craftAttempts) {
      const before=attempt.context, now=craftContext(item);
      // Consuming ingredients without producing anything is not a reason to
      // spend another batch. A replenishment, new station or output is.
      if (before.owned===now.owned && before.stations===now.stations && !(before.full&&!now.full) &&
          !now.inputs.some((n,i)=>n>before.inputs[i])) {
        attempt.context=now;
        continue;
      }
      failures.delete(attempt.id);
      craftAttempts.delete(item);
    }
  }
  const sourceCache = new Map(), observedByBlock = new Map();
  const sourceDistance=p=>distance(p,o.self.position)+Math.max(0,p.y-o.self.position.y-3)*4;
  const knownSources = item => {
    if (!sourceCache.has(item)) sourceCache.set(item, (sourcesByItem.get(item) || []).flatMap(s => (observedByBlock.get(s.block) || []).map(b => ({ ...s, ...b }))).filter(s=>!client?.protection || client.protection.check({operation:'dig',dimension:o.dimension,position:s.position,block:getBlock(s.position),getBlock}).allowed)
      .sort((a, b) => sourceDistance(a.position) + learnedCost({skill:'dig',args:{...a.position,block:a.block}}) - sourceDistance(b.position) - learnedCost({skill:'dig',args:{...b.position,block:b.block}})));
    return sourceCache.get(item);
  };
  // A seam can still be harvested from a different stance. Assess the
  // deposit separately from permission to remove a block under our feet.
  const safeDeposit = p => {
    const b = getBlock(p); if (!b || !b.diggable || isHazard(b) || b.hardness < 0 || /^(?:sand|red_sand|.*_concrete_powder|(?:chipped_|damaged_)?anvil|pointed_dripstone)$/.test(b.name)) return false;
    if(/^(?:nether_gold_ore|gold_block|gilded_blackstone)$/.test(b.name)&&piglinAngerRisk(o.dimension,p,o.entities||[]))return false;
    if (client?.protection && !client.protection.check({operation:'dig',dimension:o.dimension,position:p,block:b,getBlock}).allowed) return false;
    if(fluidAt(b))return false;
    if(b.name==='obsidian'){
      const below=getBlock({...p,y:p.y-1});
      if(!below||isHazard(below)||fluidAt(below))return false;
    }
    return [[0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]].every(([x, y, z]) => {
      const n=getBlock({x:p.x+x,y:p.y+y,z:p.z+z});
      return n&&!isHazard(n)&&!fluidAt(n)&&!(y&&/^(?:sand|red_sand|gravel|.*_concrete_powder|(?:chipped_|damaged_)?anvil|pointed_dripstone)$/.test(n.name));
    });
  };
  const safeDig = p => {
    const here = floor(o.self.position);
    return (p.x!==here.x||p.z!==here.z||p.y>=here.y)&&safeDeposit(p);
  };
  const sourceRank = source => {
    if (!client?.world) return 2;
    const p = source.position, eye = {...o.self.position, y:o.self.position.y + 1.62};
    const target = {x:p.x + .5, y:p.y + .5, z:p.z + .5}, d = distance(eye, target);
    // A short vertical ray can reach the next log from the same footing.
    // Keep the height limit for remote approaches and heavy mining drops.
    const overhead=d<=4.3&&p.y>o.self.position.y&&taxonomy.has(source.block,'logs');
    if (d > 8.5 || !overhead&&Math.abs(p.y - o.self.position.y) > 2 || unreachable.has(key(p)) || !safeDig(p)) return 2;
    // A ray through the shared corner of solid cells cannot expose a face.
    if((source.block===rid('obsidian')||source.block.endsWith('_ore'))&&![[0,1,0],[0,-1,0],[1,0,0],[-1,0,0],[0,0,1],[0,0,-1]]
      .some(([x,y,z])=>isAir(getBlock({x:p.x+x,y:p.y+y,z:p.z+z}))))return 2;
    const ray = traceVisibility({origin:eye, target, maxDistance:8.5, getBlock:q=>key(q)===key(p)?{shapes:[]}:getBlock(q)});
    return ray.visible ? (d <= 4.3 ? 0 : 1) : 2;
  };
  // Compare across species before committing a recipe to one member of a class.
  const preferredMember = (members, requireVisible=false) => {
    let best;
    for (const item of members) for (const source of knownSources(item)) {
      const p = source.position;
      if (unreachable.has(key(p))) continue;
      const owner = peer?.owner(`block/${o.dimension}/${p.x}/${p.y}/${p.z}`);
      if (owner && owner !== peer.id) continue;
      const action = response('dig',{...p,block:source.block},'Check source.').action;
      if (blocked(action)) continue;
      const actual = getBlock(p);
      if (actual && (rid(actual.name) !== source.block || !safeDig(p))) continue;
      const rank = client?.world && !actual ? 3 : sourceRank(source);
      if (requireVisible && rank > 1) continue;
      const cost = sourceDistance(p) + learnedCost({skill:'dig',args:{...p,block:source.block}});
      if (!best || rank < best.rank || (rank === best.rank && cost < best.cost)) best = {item, rank, cost};
    }
    return best?.item;
  };
  // A reported ore position can be close, yet hidden behind a thin wall.
  // Open just the observed obstruction, then re-evaluate from a fresh scan.
  function exposeNearbyOre(sources,{oneCut=false}={}) {
    const feet = floor(o.self.position), eye = {...o.self.position, y:o.self.position.y + 1.62};
    for (const {position:p,block} of sources.slice(0,8)) {
      if (!(block.endsWith('_ore')||block===rid('obsidian')) || p.y < feet.y || p.y > feet.y + 2 || !safeDig(p) || rid(getBlock(p).name) !== block) continue;
      const owner = peer?.owner(`block/${o.dimension}/${p.x}/${p.y}/${p.z}`);
      if (owner && owner !== peer.id) continue;
      const target = {x:p.x+.5,y:p.y+.5,z:p.z+.5};
      const ray = traceVisibility({origin:eye,target,maxDistance:5,getBlock:q=>key(q)===key(p)?{shapes:[]}:getBlock(q)});
      if (ray.reason !== 'blocked') continue;
      const q = ray.position, wall = getBlock(q);
      if (q.y < feet.y || q.y > feet.y+1 || !/^(?:stone|deepslate|granite|andesite|diorite|tuff|netherrack)$/.test(wall?.name)) continue;
      if (!safeDig(q) || !isFullBlock(getBlock({...q,y:feet.y-1})) || unreachable.has(key(q))) continue;
      if (distance(eye,{x:q.x+.5,y:q.y+.5,z:q.z+.5}) > 4.3) continue;
      if(oneCut){
        if(occupied(q)||occupied(p)||unreachable.has(key(p)))continue;
        const empty={shapes:[]};
        if(!traceVisibility({origin:eye,target:{x:q.x+.5,y:q.y+.5,z:q.z+.5},maxDistance:4.3,
          getBlock:a=>key(a)===key(q)?empty:getBlock(a)}).visible)continue;
        if(!traceVisibility({origin:eye,target,maxDistance:4.3,
          getBlock:a=>key(a)===key(p)||key(a)===key(q)?empty:getBlock(a)}).visible)continue;
      }
      const step = response('dig',{...q,block:rid(wall.name),dropRequired:false},`Expose a nearby ${block} face through observed terrain.`);
      if (!blocked(step.action)) return step;
    }
    return null;
  }
  let awaitingDecision = false;
  const updateMemory = () => {
    if (dimension !== o.dimension) {
      releaseClaim();
      failures.clear(); failedStations.clear(); craftAttempts.clear(); state.lastFailure=null;
      memory.clear(); unreachable.clear(); unreachableRoutes.clear(); recentLandings.clear(); visited.length=0;
      sealedObsidian.clear();scouting=scoutGoal=scoutAction=null;
      coolingAction=bucketPlan=null;retryBucketAt=0;
      trail.clear(); deadEnds.clear(); pendingRetreat=null; pendingStep=null;
      heading=null; elevation=null; dimension=o.dimension;
    }
    refreshCraftAttempts();
    for(const [id,failure]of unreachableRoutes)if(key(o.self.position)!==key(failure.from)||routeStamp(failure.from,failure.to)!==failure.stamp){unreachableRoutes.delete(id);failures.delete(id);}
    if (spatial) for (const b of spatial.entries({ dimension, near: floor(o.self.position) }).slice(0, maxMemory)) {
      if (!memory.has(key(b.position))) memory.set(key(b.position), { name: b.name, position: { ...b.position } });
    }
    for (const [id, failure] of unreachable) {
      if (distance(failure.from, o.self.position) >= 3 || getBlock(failure.position)?.name !== failure.block ||
          (failure.stamp && routeStamp(failure.origin, failure.position) !== failure.stamp)) {
        unreachable.delete(id);
        failures.delete(failure.actionId);
      }
    }
    for (const [id, b] of memory) { const actual = getBlock(b.position); if (actual && rid(actual.name) !== b.name) memory.delete(id); }
    const observed = [...(o.world?.sampledBlocks || [])];
    // A global scan may omit common rock or predate the last water pour.
    if (client?.world) {
      const p=floor(o.self.position);
      for(let y=-3;y<=2;y++)for(let x=-5;x<=5;x++)for(let z=-5;z<=5;z++){
        const position={x:p.x+x,y:p.y+y,z:p.z+z},b=getBlock(position);
        if(b&&(/^(stone|cobblestone|deepslate|cobbled_deepslate|blackstone)$/.test(b.name)||cooling&&b.name==='obsidian'))
          observed.push({name:rid(b.name),position});
      }
    }
    for (const b of observed) if (finitePoint(b.position) && typeof b.name === 'string') { memory.delete(key(b.position)); memory.set(key(b.position), { name: rid(b.name), position: { ...b.position } }); }
    while (memory.size > maxMemory) memory.delete(memory.keys().next().value);
    const p = floor(o.self.position); if (!visited.some(v => key(v) === key(p))) { visited.push(p); if (visited.length > 512) visited.shift(); }
    if (client?.world && (o.self.onGround ?? client.state?.onGround) !== false) {
      trail.observe(p);
      if (pendingRetreat && key(p)===key(pendingRetreat.to)) {
        deadEnds.set(key(pendingRetreat.from),pendingRetreat.stamp);
        if (deadEnds.size>64) deadEnds.delete(deadEnds.keys().next().value);
      }
      pendingRetreat=null;
    }
    if (pendingStep && key(p)!==key(pendingStep.from)) pendingStep=null;
    for (const stage of basicStages) if (count(o, stage) || ['crafting_table', 'furnace'].includes(stage) && station(rid(stage))) milestones.add(stage);
  };

  const estimate = (item, n = 1, ancestors = []) => {
    const missing = Math.max(0, n - count(o, item)); if (!missing) return 0;
    if (ancestors.includes(item) || ancestors.length > 12 || ++evaluations > maxRecipeNodes) return 1e6;
    const cacheKey = item + ':' + n; if (estimates.has(cacheKey)) return estimates.get(cacheKey);
    const next = [...ancestors, item], sources = knownSources(item);
    let cost = sources.length ? missing * (2 + Math.min(256, sourceDistance(sources[0].position)) / 8 + learnedCost({skill:'dig',args:{...sources[0].position,block:sources[0].block}})) : sourcesByItem.has(item) ? 40 + missing * 4 : 1e6;
    if(mobSources[item.replace(/^minecraft:/,'')])cost=Math.min(cost,50+missing*10);
    const smelting=furnaceRecipe(item);
    if(smelting)cost=Math.min(cost,missing*4+Math.min(...smelting.inputs.filter(n=>catalog.item(rid(n))).map(n=>estimate(rid(n),missing,next))));
    for (const recipe of recipesFor(item)) {
      const batches = Math.ceil(missing / recipe.output.count);
      const total = 1 + recipe.ingredients.reduce((sum, g) => sum + Math.min(...g.choices.map(choice => estimate(choice, g.count * batches, next))), 0);
      cost = Math.min(cost, total);
    }
    estimates.set(cacheKey, cost); return cost;
  };

  // Provision at the entrance, using carried materials and nearby faces only.
  // A shortage underground must not recursively launch a second mining trip.
  function prepareDeepTrip(item,{carriedOnly=false}={}) {
    const tools=client.registry && client.inventory?.items?.() || [];
    const healthy=pickaxes.slice(1).map(name=>{
      const worn=tools.filter(t=>{
        if (rid(t.name)!==rid(name)) return false;
        const remaining=remainingDurability(t,client.registry);
        return remaining>1 && remaining<16;
      }).length;
      return Math.max(0,count(o,name)-worn);
    });
    const strong=healthy.slice(1).reduce((a,b)=>a+b,0);
    const needsIron=['diamond','raw_gold','gold_ore','redstone'].some(n=>item===rid(n));
    const ironAvailable=count(o,'iron_ingot')-(goal[rid('iron_ingot')]||0)>=3;
    const replaceIron=needsIron && !strong && ironAvailable;
    if (!replaceIron && healthy[0]+strong>=2) return null;
    const shortage=healthy[0]+strong ? null : {action:null,reason:'The last pickaxe is nearly broken. Prepare a replacement before descending.'};

    const logs=taxonomy.members('logs').filter(id=>catalog.item(id));
    const wood=taxonomy.members('planks').reduce((n,id)=>n+count(o,id),0) +
      4*logs.reduce((n,id)=>n+count(o,id),0);
    const required=(station(rid('crafting_table')) || count(o,'crafting_table') ? 0 : 4) + (count(o,'stick')>=2 ? 0 : 2);
    if (wood<required) {
      if(carriedOnly)return null;
      const visible=preferredMember(logs,true);
      return visible ? ensure(visible,count(o,visible)+1,[item]) : shortage;
    }

    const materials=['cobblestone','cobbled_deepslate','blackstone'].map(rid).filter(id=>catalog.item(id));
    const stone=materials.find(id=>count(o,id)>=3);
    if(carriedOnly&&!stone)return null;
    // Keep an iron-tier pick for ore. Stone handles the bulk of the shaft.
    const spare=replaceIron || (!stone && ironAvailable && needsIron) ? 'iron_pickaxe' : 'stone_pickaxe';
    if (!stone && spare==='stone_pickaxe') {
      const local=materials.sort((a,b)=>count(o,b)-count(o,a)).find(id=>knownSources(id).some(s=>sourceRank(s)===0));
      if (!local) return shortage;
      const supply=ensure(local,3,[item]);
      return supply?.action?.skill==='dig' ? {...supply,reason:'Collect nearby stone for a spare pickaxe before descending.'} : shortage;
    }
    const plan=ensure(spare,count(o,spare)+1,[item]);
    return plan?.action ? {...plan,reason:`Prepare a spare ${spare} before deep mining. ${plan.reason}`} : plan;
  }

  // Route to a standing position from which a dry face can be mined.
  // In layered gravel only the top is safe. Walking horizontally at the
  // height of the base can otherwise circle the same deposit indefinitely.
  function localAccess(sources,accept,reason){
    if(o.self.onGround===false)return null;
    const start=floor(o.self.position);
    const targets=sources.filter(s=>accept(s.block)&&distance(start,s.position)<=14&&
      !unreachable.has(key(s.position))&&safeDeposit(s.position)&&rid(getBlock(s.position).name)===s.block);
    if(!targets.some(s=>distance(start,s.position)<=8.5))return null;
    const access=planVeinAccess({start,targets:targets.map(s=>s.position),getBlock,occupied,
      canDig:p=>safeDig(p)&&!unreachable.has(key(p)),
      avoid:p=>retrace(p)?1.5:0,
      blocked:a=>blocked(response(a.skill,a.args,reason).action)});
    if(!access)return null;
    pendingStep=null;
    return response(access.skill,access.args,reason);
  }

  function explore(item, preferred) {
    if (!exploration || !client?.world) return { action: null, reason: `No available source ${item}; Unavailable.` };
    const gravelVein=item===rid('flint')&&preferred?.block===rid('gravel');
    const ore = gravelVein||/(?:diamond|obsidian|raw_iron|raw_gold|iron_ore|gold_ore|redstone|lapis_lazuli|gold_nugget|quartz|ancient_debris|coal|cobblestone|cobbled_deepslate)$/.test(item), p = floor(o.self.position);
    if(ore&&o.dimension==='minecraft:overworld'&&o.self.onGround!==false&&digStaircase){
      const exit=planCanopyExit({position:p,getBlock,occupied,canDig:q=>safeDig(q)&&!unreachable.has(key(q)),
        blocked:q=>blocked(response('navigate',{...q,range:0,bridge:false,excavate:false,sprintJump:false,maxDrop:3}).action)});
      if(exit){
        const step=response(exit.skill,exit.args,'Descend from the canopy on a route with verified landings.');
        if(!blocked(step.action))return step;
      }
    }
    const levels=o.dimension==='minecraft:the_nether'?{ancient_debris:15,gold_nugget:32,quartz:32}:
      serverProtocol<757?{obsidian:11,diamond:11,iron_ore:32,raw_iron:32,gold_ore:12,raw_gold:12,redstone:11,lapis_lazuli:15}:
        {obsidian:-53,diamond:-54,raw_iron:16,raw_gold:-16,redstone:-54,lapis_lazuli:0};
    const vein = ore && (gravelVein || preferred?.block?.endsWith('_ore') || preferred?.block===rid('obsidian')) && safeDig(preferred.position)
      && rid(getBlock(preferred.position).name) === preferred.block ? preferred.position : null;
    // A distant deposit may have a covered face. That affects harvesting
    // safety, not the direction of travel needed to reach its elevation.
    const nearbyVein=vein&&preferred?.block?.endsWith('_ore')&&distance(vein,p)<=24;
    const ascending=preferred?.position.y>p.y+2 && (!ore||gravelVein||nearbyVein||item===rid('obsidian'));
    const observedPortal=item===rid('obsidian')&&preferred?.block===rid('obsidian')&&
      getBlock(preferred.position)?.name==='obsidian';
    const destinationY = ascending||observedPortal?preferred.position.y:Math.max((client.world.minY ?? -64)+2,vein?.y ?? levels[item.replace(/^minecraft:/,'')] ?? p.y-8);
    if (pendingStep && pendingStep.item!==item) pendingStep=null;
    if (ore && digStaircase && !pendingStep && p.y-destinationY>=12 && hasPickaxe(1)) {
      const provision=prepareDeepTrip(item);
      if (provision) return provision;
    }
    // Before opening a shaft, test a known, walkable descent into a cave.
    // This is based on observed blocks and a complete route, never on an assumed void.
    if (ore && !pendingStep && p.y > destinationY + 3 && (!vein || distance(vein,p)>16)) {
      cavePlanner??=explorationPlanner?.fork?.()??false;
      const buildingStone=/^minecraft:(?:cobblestone|cobbled_deepslate)$/.test(item);
      const caveOptions={position:p,getBlock,mode:'ores',visited,radius:buildingStone?8:32,maxNodes:1800,maxCandidates:buildingStone?8:24,maxDrop:1,context:'cave-before-shaft'};
      const cave=cavePlanner?cavePlanner.poll(caveOptions):planExploration(caveOptions);
      if(cave.status==='pending'){awaitingDecision=true;return {action:null,reason:cave.reason};}
      if(cave.status==='planned' && cave.target.y <= p.y - 3){
        const result=response('navigate',{...cave.target,range:0,bridge:false,excavate:false,maxDrop:1},'Explore a cave through steps that can also be climbed on the return trip.');
        if(!blocked(result.action))return result;
      }
    }
    // Reacquire surface resources after cave work using a supported ascending staircase.
    // Staircases remove adjacent headroom, never the supporting block under the bot.
    if ((ascending || ore&&hasPickaxe(0)) && digStaircase) {
      const seen = new Set(visited.map(key));
      const digCost=clearanceCost(client,preservePickaxeTier);
      const deadEnd = to => {
        const stamp=deadEnds.get(key(to));
        if (!stamp) return false;
        if (stamp===routeStamp(to)) return true;
        deadEnds.delete(key(to));
        return false;
      };
      const commit = (to,result) => {
        result.priority=Math.max(priority,81);
        pendingStep={from:p,to,item};
        heading=[to.x-p.x,to.z-p.z];
        return result;
      };
      const clear = q => response('dig',{...q,block:rid(getBlock(q).name),dropRequired:false},
        'Clear observed terrain for a supported passage.');
      if (ascending) {
        const step=planSafeAscent({position:p,toward:preferred.position,getBlock,digCost,maxDetour:3,lookAhead:4,
          occupied:q=>(q.y===p.y && seen.has(key(q))) || deadEnd(q) || occupied(q) ||
            blocked(response('navigate',{...q,range:0,bridge:false,maxDrop:1}).action),
          canDig:(b,q)=>isRouteTerrain(b) && safeDig(q) && !unreachable.has(key(q)) && !blocked(clear(q).action)});
        if (step) {
          const result = step.action.skill==='dig' ? clear(floor(step.action.args)) : response('navigate',step.action.args,step.reason);
          result.reason=step.reason;
          return commit(step.destination,result);
        }
      } else {
        const dirs = [[1,0],[0,1],[-1,0],[0,-1]];
        if (!heading) heading=dirs[[...String(client.options?.username||'')].reduce((a,c)=>a+c.charCodeAt(0),0)%4];
        const ranked = [heading,...dirs.filter(([x,z])=>x!==heading[0] || z!==heading[1])];
        const options=[];
        // Complete a partially cleared step first. Otherwise prefer descent, then
        // minimize the actual break time among equally useful directions.
        for (const y of p.y>destinationY?[p.y-1,p.y]:[p.y]) {
          for (const [dx,dz] of ranked) {
            const to={x:p.x+dx,y,z:p.z+dz};
            if (seen.has(key(to)) || occupied(to) || !isFullBlock(getBlock({...to,y:y-1}))) continue;
            const cells=[];
            for (let h=p.y+1;h>=y;h--) if (!isAir(getBlock({...to,y:h}))) cells.push({...to,y:h});
            if (cells.some(q=>!safeDig(q) || unreachable.has(key(q)))) continue;
            const q=cells[0], b=q && getBlock(q);
            const resource=b && sourcesByItem.get(item)?.some(s=>s.block===rid(b.name));
            const result = !q ? response('navigate',{...to,range:0,bridge:false,maxDrop:1},`Follow the supported staircase toward ${destinationY}.`)
              : resource || !isRouteTerrain(b) ? response('dig',{...q,block:rid(b.name)},`Mine a supported step for ${item}.`) : clear(q);
            if (blocked(result.action)) continue;
            if (pendingStep && key(pendingStep.to)===key(to)) return commit(to,result);
            const cost=cells.reduce((sum,c)=>sum+digCost(getBlock(c)),0);
            options.push({to,result,cost,distance:preferred?distance(to,preferred.position):0});
          }
        }
        const best=options.sort((a,b)=>a.to.y-b.to.y || a.distance-b.distance || a.cost-b.cost)[0];
        if (best) return commit(best.to,best.result);
      }
      pendingStep = null;
      const retreat = to => response('navigate',{...to,range:0,bridge:false,excavate:true,maxDrop:1},
        'Return to a verified landing and try another passage.');
      const unavailable = to => deadEnd(to) || occupied(to) || blocked(retreat(to).action);
      const previous=trail.previous(p,unavailable);
      if (previous) {
        pendingRetreat={from:p,to:previous,stamp:routeStamp(p)};
        const result=retreat(previous);
        result.priority=Math.max(priority,81);
        return result;
      }
      // A new reactor may have no trail. Retain the bounded search for an observed exit.
      const exits=[];
      for(let y=p.y+1;y<=p.y+4;y++)for(let x=p.x-4;x<=p.x+4;x++)for(let z=p.z-4;z<=p.z+4;z++){
        const v={x,y,z};
        if(isAir(getBlock(v))&&isAir(getBlock({...v,y:y+1}))&&isFullBlock(getBlock({...v,y:y-1}))) exits.push(v);
      }
      const exit=exits.sort((a,b)=>distance(a,p)-distance(b,p)).find(v=>!unavailable(v));
      if (exit) return {...retreat(exit),priority:Math.max(priority,81)};
    }
    const searchOptions = { position: p, getBlock, mode: ore ? 'ores' : 'surface', visited, radius: 24, maxNodes: 800, maxCandidates: 8, maxDrop:1, candidateCost: target => learnedCost({skill:'navigate',args:{...target,range:0}}) + (preferred ? Math.max(0, 24 + distance(target, preferred.position) - distance(p, preferred.position)) / 3 : 0) };
    const search = explorationPlanner ? explorationPlanner.poll({ ...searchOptions, context: item + ':' + (preferred ? key(preferred.position) : '') }) : planExploration(searchOptions);
    if (search.status === 'pending') {awaitingDecision=true;return { action: null, reason: search.reason };}
    if (search.status === 'planned') {
      const result = response('navigate', { ...search.target, range: 0, maxDrop:1 }, search.reason);
      if (!blocked(result.action)) return result;
    }
    return { action: null, reason: `No safe route to ${item} in the observed terrain.` };
  }

  function reuseGravel(){
    const block=rid('gravel');
    if(!client?.world||!exploration||!digStaircase||o.self.onGround===false||
      count(o,block)<=(goal[block]||0))return;
    const p=floor(o.self.position);
    for(const [dx,dz] of [[1,0],[0,1],[-1,0],[0,-1]]){
      const q={x:p.x+dx,y:p.y,z:p.z+dz},base={...q,y:q.y-1};
      if(!isAir(getBlock(q))||!isAir(getBlock({...q,y:q.y+1}))||!isFullBlock(getBlock(base))||
         isHazard(getBlock(base))||occupied(q))continue;
      if([[1,0],[0,1],[-1,0],[0,-1]].some(([x,z])=>{
        const b=getBlock({x:q.x+x,y:q.y,z:q.z+z});
        return !b||isHazard(b);
      }))continue;
      if(client.protection&&['place','dig'].some(operation=>!client.protection.check({
        operation,dimension:o.dimension,position:q,block:operation==='place'?getBlock(q):{name:'gravel'},getBlock
      }).allowed))continue;
      const step=response('place',{...q,block},'Try carried gravel for flint on a supported, unoccupied cell.');
      if(!blocked(step.action))return step;
    }
  }

  // Rejoin a known forest after mining. A log is a direction cue only. Do
  // not dig toward mobs behind walls, assume a sea level, or chase treetops.
  function surfaceLandmark(){
    if (!exploration || !digStaircase || !client?.world || !hasPickaxe(0) ||
        o.dimension!=='minecraft:overworld' || o.self.onGround===false) return;
    const p=floor(o.self.position);
    let target,score=Infinity;
    for (const id of taxonomy.members('logs')) {
      for (const block of observedByBlock.get(id)||[]) {
        const q=block.position;
        if(q.y<=p.y+3)continue;
        const d=distance(q,p);
        if(d<score&&getBlock(q)?.name===id.replace(/^minecraft:/,'')){
          target=block;
          score=d;
        }
      }
    }
    if(target&&!hasOpenSky({position:p,getBlock,maxY:client.world.height+client.world.minY||320}))return target;
  }

  function scoutObsidian(deposit=null){
    const p=floor(o.self.position);
    // A short dig for bucket iron can cross the surface travel threshold.
    // Finish that local task before deciding whether to climb back out.
    if(!deposit&&cooling){
      const noBucket=!count(o,'bucket')&&!count(o,'water_bucket');
      const ingots=count(o,'iron_ingot'),ore=legacyOres?'iron_ore':'raw_iron';
      const iron=ingots+count(o,ore),progress=iron*4+ingots,now=clock();
      // Crossing the radius of the third block, or a delay between
      // digging a block and collecting it, must not reverse the route.
      // Only confirmed inventory progress can extend the detour.
      if(!noBucket)bucketPlan=null;
      if(bucketPlan&&progress>bucketPlan.progress)bucketPlan={progress,until:now+120000};
      if(bucketPlan&&now>=bucketPlan.until){
        bucketPlan=null;
        retryBucketAt=now+120000;
      }
      const local=noBucket&&!bucketPlan&&now>=retryBucketAt&&iron<3?knownSources(rid(ore)).filter(s=>
        distance(p,s.position)<=12&&s.block.endsWith('iron_ore')&&rid(getBlock(s.position)?.name??'air')===s.block&&
        !unreachable.has(key(s.position))&&safeDeposit(s.position)).length:0;
      if(noBucket&&!bucketPlan&&now>=retryBucketAt&&iron+local>=3)bucketPlan={progress,until:now+120000};
      if(bucketPlan){
        const make=ensure('bucket',1,[rid('obsidian')]);
        if(make?.action&&!blocked(make.action))return make;
      }
      // A dry bank may already be visible in a cave. Check it before
      // committing to the long climb back to daylight.
      if(client.state&&client.inventory?.items&&!noBucket){
        const next=cooling.react(o);
        if(next?.action){coolingAction=actionKey(next.action);return next;}
      }
    }
    const landmark=!deposit&&surfaceLandmark();
    if(landmark&&!scouting)return explore(rid('obsidian'),landmark);
    if(!scoutGoal||Math.hypot(p.x-scoutGoal.x,p.z-scoutGoal.z)<20){
      const angle=Math.atan2(p.z,p.x);
      scoutGoal={x:p.x+Math.round(256*Math.cos(angle)),y:Math.max(64,p.y),z:p.z+Math.round(256*Math.sin(angle))};
    }
    if(p.y<60&&!hasOpenSky({position:p,getBlock,maxY:(client.world.minY+client.world.height)||320}))
      return explore(rid('obsidian'),{position:scoutGoal});
    if(!client.state||!client.inventory?.items)return {action:null,reason:'Await a loaded approach to another obsidian deposit.'};
    scouting??=createTerrainTraveller({client,clock});
    // Keep one travel history across the lip of a shaft. A small
    // overhang can otherwise toggle between two independent controllers.
    const course=surfaceCourse(p,deposit??scoutGoal,getBlock,client.world.minY+client.world.height||320);
    const step=scouting.react(o,course.goal,{vertical:course.vertical,reason:deposit?
      'Walk over verified terrain to the observed obsidian before excavating.':
      'Scout new terrain for an accessible obsidian deposit.'});
    if(step.action)scoutAction=actionKey(step.action);
    return step;
  }

  // The drop is on a sound landing, but a two-block tunnel above it
  // leaves no room for our head during the first half of the descent.
  function recoverMiningDrop(item){
    if(!exploration||!digStaircase||!client?.world||!o.drops?.length||
       !o.self.onGround||o.self.freeInventorySlots===0||!hasPickaxe(0)||
       !/^minecraft:(?:cobblestone|cobbled_deepslate|raw_iron|raw_gold|iron_ore|gold_ore|diamond|coal|flint|obsidian)$/.test(item))return;
    const feet=floor(o.self.position);
    if(!isFullBlock(getBlock({...feet,y:feet.y-1})))return;
    for(const drop of o.drops){
      if(drop.item!==item||drop.id==null||!finitePoint(drop.position))continue;
      const q=floor(drop.position),head={...q,y:q.y+2};
      if(q.y!==feet.y-1||Math.abs(q.x-feet.x)+Math.abs(q.z-feet.z)!==1||
         !isFullBlock(getBlock({...q,y:q.y-1}))||!isAir(getBlock(q))||
         !isAir(getBlock({...q,y:q.y+1}))||occupied(q)||occupied(head))continue;
      const b=getBlock(head);
      if(isAir(b)){
        const pickup=response('collect',{item,entityId:String(drop.id),beforeCount:count(o,item),
          origin:drop.position,timeoutMs:6000},'Collect the observed material on the lower step.');
        if(!blocked(pickup.action))return pickup;
      }else if(isFullBlock(b)&&isRouteTerrain(b)&&safeDig(head)&&!unreachable.has(key(head))){
        const opening=response('dig',{...head,block:rid(b.name),dropRequired:false},
          'Clear headroom for a one-step descent to an observed mining drop.');
        if(!blocked(opening.action))return opening;
      }
    }
  }

  function ensure(item, amount, ancestors = []) {
    item = rid(item); const missing = Math.max(0, amount - count(o, item)); if (!missing) return null;
    if (ancestors.includes(item) || ancestors.length >= 16) return { action: null, reason: `Cyclic or excessive dependency chain for ${item}.` };
    const next = [...ancestors, item];
    if(trace.length<32)trace.push({item,required:amount,missing,parent:ancestors.at(-1)||null});
    const mobs=mobSources[item.replace(/^minecraft:/,'')];
    const pickup=recoverMiningDrop(item);
    if(pickup)return pickup;
    if(mobs){
      for(const drop of o.drops||[]){
        if(drop.item!==item)continue;
        const next=response('collect',{item,entityId:drop.id,origin:drop.position,timeoutMs:6000},`Pick up observed ${item}.`);
        if(!blocked(next.action))return next;
      }
      const prey=(o.entities||[]).filter(e=>mobs.includes(e.name)&&e.kind!=='player'&&!e.isBaby&&!e.named&&
        e.visible!==false&&finitePoint(e.position)&&distance(e.position,o.self.position)<=32);
      const cost=e=>distance(e.position,o.self.position)-(e.onScreen&&e.visible===true?1.5:0);
      for(const mob of prey.sort((a,b)=>cost(a)-cost(b))){
        const next=distance(mob.position,o.self.position)>2.8?
          response('navigate',{...floor(mob.position),range:1,bridge:false,sprintJump:false},`Approach the observed ${mob.name}.`):
          response('combat',{entityId:mob.id,maxDistance:5,durationMs:600},`Hunt the observed ${mob.name} for ${item}.`);
        if(!blocked(next.action))return next;
      }
      // Distant animals are route hints. Check visibility again on arrival.
      if(exploration&&client?.world&&o.dimension==='minecraft:overworld'&&
        ['feather','chicken','leather','beef','porkchop','mutton'].some(n=>rid(n)===item)&&
        o.self.health>8&&o.self.onGround!==false&&!o.entities?.some(e=>e.hostile&&finitePoint(e.position)&&
          distance(e.position,o.self.position)<12)){
        const sightings=(o.entities||[]).filter(e=>mobs.includes(e.name)&&e.kind!=='player'&&!e.isBaby&&!e.named&&
          finitePoint(e.position)&&Math.abs(e.position.y-o.self.position.y)<=10&&
          distance(e.position,o.self.position)<=96&&distance(e.position,o.self.position)>4);
        for(const e of sightings.sort((a,b)=>cost(a)-cost(b))){
          const q=floor(e.position);
          if(!getBlock(q))continue;
          const step=response('navigate',{...q,range:e.visible===false?1:3,bridge:false,excavate:false,
            sprintJump:false,maxDrop:2},`Search for ${item} near a known ${e.name} sighting.`);
          if(!blocked(step.action))return step;
        }
      }
      return explore(item,item===rid('blaze_rod')?undefined:surfaceLandmark());
    }
    const smelting=furnaceRecipe(item);
    // Nether gold drops nuggets. Do not search for Overworld raw gold while nine nuggets are ready.
    const craftInstead=recipesFor(item).some(r=>{
      const available={...o.inventory};for(const g of r.ingredients){let needed=g.count*Math.ceil(missing/r.output.count);for(const choice of g.choices){const n=Math.min(needed,available[choice]||0);available[choice]=(available[choice]||0)-n;needed-=n;}if(needed)return false;}return true;
    })||o.dimension==='minecraft:the_nether'&&item===rid('gold_ingot');
    if (smelting&&!craftInstead) {
      const inputs=smelting.inputs.filter(n=>catalog.item(rid(n))).sort((a,b)=>estimate(rid(a),1,next)-estimate(rid(b),1,next));
      const raw = inputs.find(n => count(o, n)) || inputs[0];
      if(!raw)return {action:null,reason:`No input for smelting ${item}.`};
      // A pair of planks lasts three smelts. Only enlarge an already
      // available batch, never delay a short one for another mining trip.
      const inputCount = Math.min(missing,maxSmeltBatch,Math.max(2,count(o,raw)));
      const dependency = ensure(raw, inputCount, next); if (dependency) return dependency;
      // Keep batches short. Take exposed ore now. If the furnace is a
      // walk away, one verified cut can save another round trip.
      if(client?.world&&exploration&&!peer&&/^(?:raw_iron|raw_gold|iron_ore|gold_ore)$/.test(raw)&&
        count(o,raw)<Math.min(missing,8)&&hasPickaxe(raw.includes('gold')?2:1)){
        const face=knownSources(rid(raw)).find(s=>sourceRank(s)===0&&rid(getBlock(s.position).name)===s.block);
        if(face){
          const mine=response('dig',{...face.position,block:face.block},'Collect exposed ore before returning to the furnace.');
          if(!blocked(mine.action))return mine;
        }
        if(digStaircase&&station(rid('furnace'))&&!station(rid('furnace'),6)&&
           o.self.onGround&&o.self.health>=14&&o.self.food>8&&o.self.freeInventorySlots!==0&&
           !o.entities?.some(e=>(e.hostile||e.kind==='player')&&(!e.position||distance(e.position,o.self.position)<14))){
          const opening=exposeNearbyOre(knownSources(rid(raw)),{oneCut:true});
          if(opening)return opening;
        }
      }
      const coal = ['coal', 'charcoal'].find(n => count(o, n) >= Math.ceil(inputCount/fuelItems(n)));
      let fuel = coal;
      if (!fuel) {
        // A directly reachable lump of coal saves a return trip to the surface.
        // Do not start a second shaft for fuel while the first one needs supplies.
        if (client?.world && hasPickaxe(0) && !next.includes(rid('coal'))) {
          const face = knownSources(rid('coal')).find(s=>sourceRank(s)===0);
          if (face) {
            const mine=response('dig',{...face.position,block:face.block},'Use exposed coal to conserve carried wood.');
            if(!blocked(mine.action))return mine;
          }
        }
        const fuelNeeded=n=>Math.ceil(inputCount/fuelItems(n.replace(/^minecraft:/,'')));
        const planks = taxonomy.members('planks').filter(n=>fuelItems(n.replace(/^minecraft:/,''))>0).sort((a, b) => estimate(a, fuelNeeded(a)) - estimate(b, fuelNeeded(b))); fuel = planks[0];
        if (!fuel) return { action: null, reason: "No fuel recipe available." };
        if(count(o,fuel)<fuelNeeded(fuel)){
          const logs=taxonomy.members('logs');
          if(!logs.some(id=>count(o,id))&&!preferredMember(logs,true)){
            // The nearest known timber can be in a separate mineshaft.
            // Any reachable species can supply fuel once we reach the trees.
            const landmark=surfaceLandmark();
            if(landmark)return explore(fuel,landmark);
          }
        }
        const dep = ensure(fuel, fuelNeeded(fuel), next); if (dep) return dep;
      }
      if (!station(rid('furnace'),6)) {
        // A long approach can consume most of the action timeout. Let the
        // furnace have a fresh budget before placing any ingredients in it.
        if(!station(rid('furnace'))){
          const dependency = ensure('furnace', 1, next); if (dependency) return dependency;
        }
        return response('ensureStation', { station: 'furnace', gather: false }, `Reach a furnace before smelting ${item}.`);
      }
      return response('smelt', { item, count: inputCount, input: rid(raw), fuel: rid(fuel) }, `Smelt ${item} and check the furnace results.`);
    }
    let sources = knownSources(item);
    if (sourcesByItem.has(item) && !taxonomy.has(item, 'planks')) {
      const minTier = item === rid('obsidian') || item === rid('ancient_debris') ? 3 : item === rid('diamond') || item === rid('raw_gold') || item === rid('gold_ore') || item === rid('redstone') ? 2 : item === rid('raw_iron') || item === rid('iron_ore') || item === rid('lapis_lazuli') ? 1 : taxonomy.has(item, 'logs') ? -1 : sources.some(s => s.tools.length) || /(?:coal|cobblestone|cobbled_deepslate)$/.test(item) ? 0 : -1;
      if (minTier >= 0 && !hasPickaxe(minTier)) { const dep = ensure(pickaxes[minTier], 1, next); if (dep) return dep; }
      // A visible local face wins over a nearer buried cell and remote cave descent.
      const ready=new Set();
      if(client?.world){
        // A submerged ruin is a landmark, not a reason to descend when
        // a dry source can be reached via the supported ascent planner.
        if(item===rid('obsidian')){
          const known=sources.filter(s=>getBlock(s.position)?.name==='obsidian');
          const dry=known.filter(s=>safeDeposit(s.position));
          sources=dry.filter(s=>!unreachable.has(key(s.position))&&
            ((sealedObsidian.get(key(s.position))??0)<=clock()||sourceRank(s)===0));
          // Do not commit to a second deep shaft for just the buried
          // remnants of a largely submerged deposit. Nearby faces and
          // deposits large enough to finish the frame remain candidates.
          if(o.dimension==='minecraft:overworld'&&dry.length<known.length){
            sources=sources.filter(s=>{
              const p=s.position;
              if(distance(o.self.position,p)<=18||p.y>=o.self.position.y-12)return true;
              const nearby=block=>distance(p,block.position)<=12;
              const total=known.filter(nearby).length,count=dry.filter(nearby).length;
              if(total<4||count>=missing||count*2>=total)return true;
              return [[0,1,0],[0,-1,0],[1,0,0],[-1,0,0],[0,0,1],[0,0,-1]].some(([x,y,z])=>
                /^(?:cave_)?air$/.test(getBlock({x:p.x+x,y:p.y+y,z:p.z+z})?.name));
            });
          }
        }
        const ranked=sources.map((s,index)=>{
          const rank=sourceRank(s);
          if(rank<2)ready.add(s);return {s,index,rank};});
        sources=ranked.sort((a,b)=>a.rank-b.rank||a.index-b.index).map(r=>r.s);
      }
      if(item===rid('flint')&&client?.world&&![...ready].some(s=>sourceRank(s)===0)){
        const recycle=reuseGravel();
        if(recycle)return recycle;
        // Walk down a supported staircase to a real deposit. A remote dig
        // request alone cannot reach gravel under a solid layer of stone.
        const vein=sources.find(s=>safeDig(s.position)&&!unreachable.has(key(s.position)));
        if(!ready.size&&vein&&exploration&&digStaircase&&hasPickaxe(0)){
          if(preservePickaxeTier&&hasPickaxe(2)&&!count(o,'stone_pickaxe')&&
             distance(floor(o.self.position),vein.position)>=4){
            const spare=prepareDeepTrip(item,{carriedOnly:true});
            if(spare?.action)return spare;
          }
          return localAccess(sources,b=>b===rid('gravel'),'Reach the dry upper face of the gravel deposit.')??explore(item,vein);
        }
      }
      if (client?.world && exploration && digStaircase && !pendingStep && !ready.size && minTier >= 0) {
        const opening = exposeNearbyOre(sources);
        if (opening) return opening;
      }
      // Pack the wood for a portable table and sticks while trees are still
      // visible. Do not start a surface search from an existing underground mine.
      if (item === rid('diamond') && next.includes(rid('diamond_pickaxe')) && !ready.size &&
          exploration && digStaircase && client?.world && !pendingStep) {
        const logs = taxonomy.members('logs').filter(id=>catalog.item(id));
        const boards = taxonomy.members('planks').reduce((n,id)=>n+count(o,id),0);
        const reserve = boards + 4 * logs.reduce((n,id)=>n+count(o,id),0);
        const needed = (count(o,'crafting_table') ? 0 : 4) + (count(o,'stick') >= 2 ? 0 : 2);
        if (reserve < needed) {
          const wood = preferredMember(logs,true);
          if (wood) return ensure(wood,count(o,wood)+1,next);
        }
      }
      // A distant vein is an excavation target, not a directly reachable face.
      // Finish the supported step even when new scans add ore mid-descent.
      const mining = exploration && digStaircase && client?.world && minTier >= 0;
      if(mining&&item===rid('obsidian')&&o.self.onGround!==false&&sources.length&&sourceRank(sources[0])!==0){
        const step=planVeinAccess({start:floor(o.self.position),targets:sources.map(s=>s.position),getBlock,
          occupied,canDig:p=>safeDig(p)&&!unreachable.has(key(p)),
          avoid:p=>retrace(p)?1.5:0,
          blocked:a=>blocked(response(a.skill,a.args,'Verify the next mining step.').action)});
        if(step){
          pendingStep=null;
          const result=response(step.skill,step.args,'Reach dry obsidian along a supported path around the water.');
          result.priority=Math.max(priority,81);
          return result;
        }
        if(o.dimension==='minecraft:overworld'&&!ready.size){
          // A dry block encased in bedrock or water is not necessarily
          // accessible. Stop circling this pocket and try the next deposit.
          sources=sources.filter(s=>{
            if(distance(o.self.position,s.position)>14)return true;
            if(sealedObsidian.size>=128)sealedObsidian.delete(sealedObsidian.keys().next().value);
            sealedObsidian.set(key(s.position),clock()+900000);
            return false;
          });
        }
      }
      if(mining&&item===rid('obsidian')&&o.dimension==='minecraft:overworld'){
        if(!sources.length)return scoutObsidian();
        const p=o.self.position,destination=sources[0].position;
        if(client.state&&client.inventory?.items&&Math.hypot(p.x-destination.x,p.z-destination.z)>16&&
          hasOpenSky({position:p,getBlock,maxY:(client.world.minY+client.world.height)||320})){
          pendingStep=null;
          return scoutObsidian(destination);
        }
      }
      const localOre=mining&&sources.find(s=>s.block.endsWith('_ore')&&safeDeposit(s.position)&&
        !unreachable.has(key(s.position))&&rid(getBlock(s.position).name)===s.block);
      if(localOre&&sourceRank(sources[0])!==0){
        // A close seam touching a flooded pocket is not an approach
        // target. Route to a harvestable face, even if it is farther away.
        const start=floor(o.self.position),goal=localOre.position;
        if(o.self.onGround!==false&&distance(start,goal)<=8.5){
          const access=localAccess(sources,b=>b.endsWith('_ore'),'Follow a supported route around obstructions to a dry ore face.');
          if(access)return access;
        }
        // A ray through a slit does not mean a player can stand in reach.
        // Open a local supported approach before starting a global search.
        if(Math.abs(goal.y-start.y)<=2&&distance(start,goal)<=8.5){
          const action=planTerrainAdvance({start,goal,getBlock,occupied,vertical:true,
            avoid:q=>retrace(q)?3:0,
            canDig:(b,p)=>isRouteTerrain(b)&&safeDig(p)&&!unreachable.has(key(p)),
            blocked:a=>a.skill==='navigate'&&retrace(a.args)||blocked(response(a.skill,a.args,'Check a local approach.').action)});
          if(action){
            const local=response(action.skill,action.args,'Reach the observed seam through a supported local passage.');
            if(!blocked(local.action))return local;
          }
        }
      }
      if(mining&&!pendingStep&&!ready.size){
        const higher=sources.find(s=>s.block.endsWith('_ore')&&s.position.y>o.self.position.y+2&&
          distance(o.self.position,s.position)<=24&&safeDig(s.position)&&!unreachable.has(key(s.position))&&
          rid(getBlock(s.position).name)===s.block);
        if(higher&&!sources.some(s=>s.block.endsWith('_ore')&&s.position.y<=o.self.position.y+2&&
          distance(o.self.position,s.position)<distance(o.self.position,higher.position)&&
          safeDig(s.position)&&!unreachable.has(key(s.position))))return explore(item,higher);
        // An exposed face across a solid wall is still out of reach. Let
        // the existing stair planner choose a local, supported step until
        // the ore is visible. Leave open cave paths to the normal executor.
        const vein=sources.find(s=>s.block.endsWith('_ore')&&s.position.y<=o.self.position.y+2&&
          safeDig(s.position)&&!unreachable.has(key(s.position))&&rid(getBlock(s.position).name)===s.block);
        if(vein){
          const p=vein.position,eye={...o.self.position,y:o.self.position.y+1.62};
          const target={x:p.x+.5,y:p.y+.5,z:p.z+.5},d=distance(eye,target);
          // A short ray can hit the floor above a disconnected gallery.
          // Expose nearby walls at eye level first, but use a supported
          // staircase for a blocked face below the current landing.
          if((d>5||p.y<Math.floor(o.self.position.y))&&d<=32&&traceVisibility({origin:eye,target,maxDistance:32,
            getBlock:q=>key(q)===key(p)?{shapes:[]}:getBlock(q)}).reason==='blocked')return explore(item,vein);
        }
      }
      if(mining&&item===rid('obsidian')&&!ready.size&&sources.length&&
         sources.every(s=>s.position.y>o.self.position.y+2)){
        // A distant ruined portal can be in loaded chunks above a deep shaft.
        // Finish an actual stair before issuing a world-space dig request.
        return explore(item,sources[0]);
      }
      if (mining && pendingStep && !ready.size && sources.some(s=>s.block.endsWith('_ore')||s.block===rid('obsidian'))) {
        return explore(item,sources[0]);
      }
      // Prefer extending a local mine over chasing an exposed cave face many
      // levels below the surface, for which ordinary walking cannot find a path.
      if(exploration&&digStaircase&&client?.world&&minTier>=0&&sources.length&&sources.every(s=>s.position.y<o.self.position.y-4))return explore(item,sources[0]);
      if(exploration&&digStaircase&&client?.world&&taxonomy.has(item,'logs')&&!ready.size&&sources.length){
        const feet=floor(o.self.position),higher=sources.find(s=>s.position.y>feet.y+2);
        // A distant tree in a valley must not stop a miner climbing out of a tunnel.
        // A roof or repeated failed approaches are evidence to finish the local climb.
        const covered=[2,3,4,5].some(dy=>isFullBlock(getBlock({...feet,y:feet.y+dy})));
        const rejected=sources.filter(s=>unreachable.has(key(s.position))).length;
        if(higher && (covered || rejected>=2 || sources.every(s=>s.position.y>feet.y+2))){
          return explore(item,higher);
        }
      }
      // Basic building stone is under local soil: do not exhaust distant cave-face
      // candidates before opening a short, supported mining staircase.
      if(exploration&&digStaircase&&client?.world&&/^(minecraft:)?(cobblestone|cobbled_deepslate)$/.test(item)){
        const eye={...o.self.position,y:o.self.position.y+1.62};
        const immediate=ready.size>0||sources.some(s=>{
          const target={x:s.position.x+.5,y:s.position.y+.5,z:s.position.z+.5};
          return distance(eye,target)<=4.3&&safeDig(s.position)&&traceVisibility({origin:eye,target,maxDistance:4.3,getBlock:p=>key(p)===key(s.position)?{shapes:[]}:getBlock(p)}).visible;
        });
        if(!immediate)return explore(item,sources[0]);
      }
      for (const source of sources) {
        if (mining && source.block.endsWith('_ore') && source.position.y < o.self.position.y - 4) continue;
        const suspended=source.position.y>o.self.position.y+4&&isAir(getBlock({...source.position,y:source.position.y-1}))&&isAir(getBlock({...source.position,y:source.position.y-2}));
        if(client?.world&&client.registry&&minTier>=0&&(suspended||elevation?.key===key(source.position))){
          const access=planResourcePillar({position:o.self.position,target:source.position,getBlock,previous:elevation?.key===key(source.position)?elevation:null,
            canPlace:p=>!client.protection||client.protection.check({operation:'place',dimension:o.dimension,position:p,getBlock}).allowed,
            owned:p=>client.pillarBlocks?.has(`${o.dimension}/${p.x},${p.y},${p.z}`),entities:(o.entities||[]).filter(e=>String(e.id)!==String(client.state?.entityId))});
          if(access.status==='planned'){
            elevation={...access,key:key(source.position)};state.elevatedAccess=access;
            if(!client.state.onGround)return {action:null,reason:'Wait for a confirmed landing before elevated resource access.'};
            const materials=bridgeMaterials(client.registry,client.inventory.items(),{blockAtState:id=>client.world.Block.fromStateId(id,0),dimension:o.dimension});
            const available=materials.reduce((n,m)=>n+m.count,0);
            if(available<access.blocksNeeded){
              if(access.top.y>access.base.y)return response('descendPillar',{count:Math.min(8,access.top.y-access.base.y)},'Return down the verified column to replenish construction blocks.');
              if(Math.hypot(o.self.position.x-access.base.x-.5,o.self.position.z-access.base.z-.5)>6)return response('navigate',{...access.base,range:0,bridge:false,maxDrop:1},'Approach the supported staging area for an elevated resource.');
              const soil=constructionSoil({position:o.self.position,base:access.base,getBlock,canDig:safeDig});
              if(soil)return response('dig',{...soil,block:rid(getBlock(soil).name)},`Prepare construction blocks: ${available}/${access.blocksNeeded}, including a drop-catching platform.`);
              return {action:null,reason:'The elevated resource requires additional safe construction material.'};
            }
            if(Math.hypot(o.self.position.x-access.top.x-.5,o.self.position.z-access.top.z-.5)>.35||Math.abs(o.self.position.y-access.top.y)>.1)return response('navigate',{...access.top,range:0,bridge:false,maxDrop:1},'Reach the base or confirmed top of the resource column.');
            if(access.needCatch&&access.top.y>=access.stagingY){
              if(access.top.y>access.stagingY)return response('descendPillar',{count:Math.min(8,access.top.y-access.stagingY)},'Reach the underside of the resource before placing its drop-catching platform.');
              return response('place',{...access.catchBlock,block:materials[0].block},'Place a catch block against the underside of the resource before the final ascent.');
            }
            const rise=(access.needCatch?access.stagingY:source.position.y)-access.top.y;
            if(rise>0)return response('pillar',{count:Math.min(8,rise)},'Jump-place a verified side column toward the observed resource.');
          }
        }
        if (unreachable.has(key(source.position))) continue;
        const actual = getBlock(source.position);
        if (client?.world && (!actual || !safeDig(source.position))) continue;
        if(client?.world&&taxonomy.has(item,'logs')){
          const eye={...o.self.position,y:o.self.position.y+1.62},target={x:source.position.x+.5,y:source.position.y+.5,z:source.position.z+.5};
          if(distance(eye,target)<=8.5){
            const ray=traceVisibility({origin:eye,target,maxDistance:8.5,getBlock:p=>key(p)===key(source.position)?{shapes:[]}:getBlock(p)});
            const p=ray.reason==='blocked'&&ray.position,b=p&&getBlock(p);
            const leaves=b&&taxonomy.has(rid(b.name),'leaves'),surfaceSoil=b&&source.position.y>o.self.position.y&&/^(?:dirt|rooted_dirt|grass_block|podzol|mycelium)$/.test(b.name);
            if(b&&(leaves||surfaceSoil)&&safeDig(p)&&distance(eye,{x:p.x+.5,y:p.y+.5,z:p.z+.5})<=4.3){
              const opening=response('dig',{...p,block:rid(b.name)},leaves?'Clear reachable leaves covering a nearby trunk.':'Clear safe soil obstructing the final approach to a surface trunk.');
              if(!blocked(opening.action))return opening;
            }
          }
        }
        // Buried resources are remembered, but are approached by excavation, never by teleport or a fictitious path.
        // The only exposed face of a ceiling vein can be its underside.
        // Use the same reach, visibility and deposit checks as the approach.
        const exposedBase=(taxonomy.has(item,'logs')||item===rid('obsidian')||source.block.endsWith('_ore'))&&
          sourceRank(source)===0&&isAir(getBlock({...source.position,y:source.position.y-1}));
        if (actual && !exposedBase && ![[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0]].some(([x, y, z]) => isAir(getBlock({ x: source.position.x + x, y: source.position.y + y, z: source.position.z + z })))) continue;
        const result = response('dig', { ...source.position, block: source.block }, `Collect ${item} of observed ${source.block}.`);
        if (!blocked(result.action)) {
          // A closer, buried patch can be the first ranked candidate. Test
          // the vertical gap again on the actual exposed face being selected.
          if(item===rid('flint')&&exploration&&digStaircase&&client?.world&&hasPickaxe(0)&&
             source.position.y<o.self.position.y-4)return explore(item,source);
          if(peer){
            const resource=`block/${o.dimension}/${source.position.x}/${source.position.y}/${source.position.z}`;
            const owner=peer.owner(resource);
            if(owner&&owner!==peer.id)continue;
            if(claim!==resource||!peer.snapshot().claims.some(c=>c.from===peer.id&&c.resource===resource&&!c.release)){releaseClaim();claim=resource;peer.claim(resource,{bid:distance(source.position,o.self.position)/8+learnedCost(result.action),ttlMs:30000});}
            if(!peer.owns(resource)){awaitingDecision=true;return {action:null,reason:'Waiting for the resource claim.'};}
          }
          return result;
        }
      }
      return explore(item, sources[0]);
    }
    const attempt=craftAttempts.get(item);
    const stalled=attempt && (attempt.success || attempt.attempts>=2);
    const recipes = recipesFor(item).map(recipe => {
      const batchSize = Math.min(item===rid('arrow')?16:64,missing);
      const batches = Math.ceil(batchSize / recipe.output.count);
      const chosenIngredients=new Map();
      for(const g of recipe.ingredients){const item=[...g.choices].sort((a,b)=>estimate(a,g.count*batches+(chosenIngredients.get(a)||0),next)-estimate(b,g.count*batches+(chosenIngredients.get(b)||0),next))[0];chosenIngredients.set(item,(chosenIngredients.get(item)||0)+g.count*batches);}
      const requirements=[...chosenIngredients].map(([item,count])=>({item,count}));
      const action={skill:'craft',args:{item,count:batchSize,recipeId:recipe.id,gather:false}};
      return { recipe, action, requirements, score: requirements.reduce((n, r) => n + estimate(r.item, r.count, next), 0) + learnedCost(action) };
    }).sort((a, b) => a.score - b.score);
    if (!recipes.length) return { action: null, reason: `There is no supported way to get ${item}.` };
    // A cooldown must not turn a ready recipe into a search for another tree species.
    const chosen = recipes.find(r=>r.requirements.every(g=>count(o,g.item)>=g.count) && !blocked(r.action)) ?? recipes[0];
    if (stalled && (!chosen.recipe.station || station(chosen.recipe.station))) {
      return {action:null,reason:`No confirmed gain of ${item}. Waiting for new ingredients, inventory space or a different workstation.`};
    }
    const entry=trace.findLast(t=>t.item===item);if(entry){entry.recipeId=chosen.recipe.id;entry.ingredients=chosen.requirements;entry.alternatives=recipes.slice(0,4).map(r=>({recipeId:r.recipe.id,cost:r.score}));}
    // Collect a batch before returning to the workstation. Walking back after
    // every mined block prevented an excavation from ever advancing.
    for (const required of chosen.requirements) { const dependency = ensure(required.item, required.count, next); if (dependency) return dependency; }
    if (chosen.recipe.station && !station(chosen.recipe.station)) {
      // A visible mineshaft timber may be dozens of blocks away through
      // solid rock. Rejoin an observed workbench above the mine if there
      // is no wood for a portable table and no exposed local log.
      if(chosen.recipe.station===rid('crafting_table')&&!count(o,'crafting_table')&&
        exploration&&digStaircase&&client?.world&&hasPickaxe(0)&&
        o.dimension==='minecraft:overworld'&&o.self.onGround!==false){
        const logs=taxonomy.members('logs');
        const boards=taxonomy.members('planks').reduce((n,id)=>n+count(o,id),0);
        if(boards<4&&!logs.some(id=>count(o,id))&&!preferredMember(logs,true)){
          const above=(o.world?.sampledBlocks||[]).filter(b=>b.name===chosen.recipe.station&&
            b.position.y>o.self.position.y+4&&distance(b.position,o.self.position)<=96&&
            getBlock(b.position)?.name==='crafting_table').sort((a,b)=>distance(a.position,o.self.position)-distance(b.position,o.self.position))[0];
          const landmark=above||surfaceLandmark();
          if(landmark)return explore(chosen.recipe.station,landmark);
        }
      }
      const dependency = ensure(chosen.recipe.station, 1, next); if (dependency) return dependency;
      return response('ensureStation', { station: chosen.recipe.station.replace(/^minecraft:/, ''), gather: false }, "Set up the required workstation.");
    }
    return response('craft', chosen.action.args, `Craft ${item} from confirmed supplies and a usable workstation.`);
  }

  const reactor = { id: 'overmind:survival', apiVersion: 1, failureScope: 'action', managesRetries: Boolean(actionEvidence),
    react(observation) {
      countCache.clear();blockCache.clear();
      o = observation; selected = null; proposedCraft=null;
      if (!finitePoint(o.self?.position) || o.self.health == null || o.self.health <= 0) return { action: null, reason: "Survival is waiting for a live bot and position." };
      evaluations = 0; estimates = new Map(); trace = []; learnedCosts.clear(); evidenceChecks.clear(); updateMemory();
      sourceCache.clear(); observedByBlock.clear();
      for (const block of memory.values()) {
        if (!observedByBlock.has(block.name)) observedByBlock.set(block.name, []);
        observedByBlock.get(block.name).push(block);
      }
      goal={...explicit};
      for(const [selector,n]of classes){
        const members=taxonomy.members(selector.slice(1)).filter(id=>catalog.item(id)),owned=members.reduce((sum,id)=>sum+count(o,id),0);if(owned>=n)continue;
        const item=preferredMember(members)||members.sort((a,b)=>count(o,b)-count(o,a))[0];goal[item]=Math.max(goal[item]||0,count(o,item)+n-owned);
      }
      const remaining = Object.entries(goal).filter(([item, n]) => count(o, item) < n);
      state = { ...state, deferred: [], plan: [], targets: { ...goal }, completed: [...milestones], knownResources: memory.size, remaining: Object.fromEntries(remaining) };
      if (!remaining.length) { state = { ...state, status: 'completed', stage: null, reason: "The entire target set is confirmed by the current inventory." }; return { action: null, reason: state.reason }; }
      const limit = targets?0:target === 'wood' ? 1 : target === 'stone_tools' ? 4 : 5;
      const stage = basicStages.slice(0, limit).find(s => !milestones.has(s));
      awaitingDecision = false;
      const local = stage ? [[stage, 1]] : remaining.slice(0, targets ? 8 : 1);
      const choices = !pendingStep && client?.gameAdvisor ? client.gameAdvisor.prioritize(client,o,local) : local;
      let result;
      for (const [item, amount] of choices) {
        state.stage = item;
        trace = [];
        result = ensure(item, amount) || { action: null, reason: 'Waiting for a fresh observation.' };
        if (result.action && blocked(result.action)) result = { action: null, reason: 'This action is cooling down.' };
        if (result.action || awaitingDecision || pendingStep || state.deferred.length + 1 === choices.length) break;
        state.deferred.push({item, reason:result.reason});
      }
      selected = result.action;
      if (selected?.skill==='craft') proposedCraft={id:actionKey(selected),context:craftContext(selected.args.item)};
      state = { ...state, status: result.action ? 'progressing' : 'blocked', reason: result.reason, plan: trace };
      return result;
    },
    recordResult(result, action = selected) {
      if(action&&scoutAction===actionKey(action)){scouting?.recordResult(result,action);scoutAction=null;}
      if(action&&coolingAction===actionKey(action)){cooling?.recordResult(result,action);coolingAction=null;}
      if(claim&&result.outcome==='success'&&action?.skill==='dig'){peer.claim(claim,{ttlMs:6000});claim=null;}else releaseClaim();
      if (!action || result.outcome === 'cancelled') return;
      // Two successful walks between the same cells are not mining progress.
      // Remember the last few landings until an edit changes the geometry.
      if(result.outcome==='success'){
        if(action.skill==='navigate'&&finitePoint(action.args)){
          if(recentLandings.size>=16)recentLandings.delete(recentLandings.keys().next().value);
          recentLandings.set(key(floor(action.args)),clock()+30000);
        }else if(['dig','place','collect'].includes(action.skill))recentLandings.clear();
      }
      if (action.skill === 'navigate') explorationPlanner?.invalidate();
      const id = actionKey(action);
      if (proposedCraft?.id===id && ['failure','success'].includes(result.outcome) && !isTransientFailure(result.failure?.code)) {
        const item=action.args.item, previous=craftAttempts.get(item);
        craftAttempts.set(item,{...proposedCraft,attempts:(previous?.attempts||0)+1,success:result.outcome==='success'});
        if (craftAttempts.size>64) craftAttempts.delete(craftAttempts.keys().next().value);
        proposedCraft=null;
      }
      if (result.outcome === 'failure') {
        const missing = result.failure?.evidence?.facts?.missingStation;
        if (result.failure?.code === 'INSUFFICIENT_RESOURCES' && ['minecraft:crafting_table','minecraft:furnace'].includes(missing)) {
          // The executor tries all observed furnaces before attempting a
          // replacement. A missing table during that fallback is evidence
          // that the original furnace also could not be reached.
          const furnace=action.skill==='smelt'||action.skill==='ensureStation'&&
            ['furnace','minecraft:furnace'].includes(action.args?.station);
          for (const b of o?.world?.sampledBlocks || []) {
            if ((b.name !== missing&&!(furnace&&b.name===rid('furnace'))) || !stationInRange(b)) continue;
            failedStations.set(b.name+'/'+key(b.position), {from:{...o.self.position},until:clock()+60000});
            if (failedStations.size > 64) failedStations.delete(failedStations.keys().next().value);
          }
        }
        if (isTransientFailure(result.failure?.code)) {
          failures.set(id, { attempts:0, until:clock() + 300 });
          if (failures.size > 256) failures.delete(failures.keys().next().value);
          return;
        }
        // A failed return to an observed landing needs a changed approach.
        // Preserve the same terrain check for legacy route errors.
        const failedReturn=action.args?.excavate===true && result.failure?.code==='NO_PATH';
        if(action.skill==='navigate' && client?.world && finitePoint(action.args) && o?.self?.position &&
            (failedReturn || (!result.failure && /route|path/i.test(result.detail||'')))){
          const from=floor(client.state?.position||o.self.position),to=floor(action.args);
          unreachableRoutes.set(id,{from,to,revision:client.world.revision,stamp:routeStamp(from,to)});
          while(unreachableRoutes.size>256)unreachableRoutes.delete(unreachableRoutes.keys().next().value);
        }
        // A timer does not make an unreachable block reachable. Reconsider it after
        // movement or a block change; meanwhile excavate a new approach or explore.
        const unreachableFailure = ['NO_PATH','START_UNSUPPORTED','SEARCH_BUDGET','STEP_STALLED'].includes(result.failure?.code)||/reachable|achievable|route|path|\u0434\u043e\u0441\u0442\u0438\u0436\u0438\u043c\u043e\u0439|\u043c\u0430\u0440\u0448\u0440\u0443\u0442|\u043f\u0443\u0442\u0438/i.test(result.detail||'');
        if (action.skill === 'dig' && unreachableFailure && finitePoint(action.args) && o?.self?.position) {
          const origin = floor(o.self.position), position = floor(action.args);
          unreachable.set(key(action.args), {position, origin, actionId:id, from:{...o.self.position}, block:getBlock(position)?.name,
            stamp:client?.world ? routeStamp(origin,position) : null});
          while (unreachable.size > 256) unreachable.delete(unreachable.keys().next().value);
        } else if (actionEvidence && o?.dimension && action.skill!=='craft' && !failedReturn) {
          // Local approach failures already have a terrain stamp. A second timer
          // would hide a newly opened approach from the resource planner.
          actionEvidence.record({agentId:evidenceAgent,dimension:o.dimension,action,failure:result.failure||{code:'ACTION_FAILED'}});
        }
        const attempts = (failures.get(id)?.attempts || 0) + 1;
        failures.set(id, { attempts, until: clock() + Math.min(120000, 2000 * 2 ** Math.min(6, attempts - 1)) });
        state.lastFailure = { action, message: String(result.detail || "Unable to act.").slice(0, 300), attempts, ...(result.failure?{failure:result.failure}:{}) };
        if (action.skill === 'navigate') { const p = floor(action.args); visited.push(p); if (visited.length > 512) visited.shift(); pendingStep = null; }
        while (failures.size > 256) failures.delete(failures.keys().next().value);
      } else failures.delete(id);
    },
    snapshot: () => structuredClone(state),
    attach(core) { const detach=attachResults(reactor, core); return ()=>{detach();releaseClaim();}; }
  }; return reactor;
}
