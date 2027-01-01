import {assessFall} from './fall.js';
import {bedOffset,soulSandOffset,stairRise,stairEdge} from './ground-height.js';
import { navigationScheduler } from './scheduler.js';
import { blockEvidenceValue, OMActionError } from './failures.js';
import {volumeClearance} from './traversal.js';
const key = p => `${p.x},${p.y},${p.z}`;
const point = p => p && ['x', 'y', 'z'].every(k => Number.isInteger(p[k]) && Math.abs(p[k]) <= 30000000);
const directions = [[1, 0], [-1, 0], [0, 1], [0, -1], [1,1], [1,-1], [-1,1], [-1,-1]];
// Collision-free plants are traversable too; neither liquids nor portals are empty walking space.
export const isAir = b => Boolean(b && (['air', 'cave_air', 'void_air', 'minecraft:air', 'minecraft:cave_air', 'minecraft:void_air'].includes(b.name || b.id) ||
  b.boundingBox === 'empty' && Array.isArray(b.shapes) && b.shapes.length === 0 && !/(?:^|:)(?:water|lava|bubble_column|fire|soul_fire|cobweb|nether_portal|end_portal|sweet_berry_bush|wither_rose|powder_snow)$/.test(b.name || b.id)));
export const isHazard = b => b && /(?:^|:)(?:lava|water|fire|soul_fire|cactus|magma_block|powder_snow|sweet_berry_bush|wither_rose)$/.test(b.name || b.id);
export const isFullBlock = b => Boolean(b && !isHazard(b) && b.boundingBox === 'block' && (!b.shapes || b.shapes.some(s => s.length === 6 && s.every((v, i) => v === (i < 3 ? 0 : 1)))));
// Octile paths can be equal up to rounding from a different order of diagonal moves.
// Resolve those ties by distance left, then insertion order, in both sync and async A*.
const before = (a,b) => a.score<b.score || a.score===b.score && (a.h<b.h || a.h===b.h && a.order<b.order);
const closer = (a,b) => a.h<b.h || a.h===b.h && before(a,b);
class Heap {
  constructor(less=before){this.less=less;}
  values = [];
  push(v) { const a = this.values; a.push(v); let i = a.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (!this.less(v,a[p])) break; a[i] = a[p]; i = p; } a[i] = v; }
  pop() { const a = this.values, result = a[0], last = a.pop(); if (a.length) { let i = 0; while (i * 2 + 1 < a.length) { let j = i * 2 + 1; if (j + 1 < a.length && this.less(a[j+1],a[j])) j++; if (!this.less(a[j],last)) break; a[i] = a[j]; i = j; } a[i] = last; } return result; }
}

/** Bounded A* on observed voxels. Each node is a feet position; unknown space is never air. */
function* routeSearch({ start, goal, goals, getBlock, occupied = () => false, edgeCost = () => 0, range = 0, maxNodes = 12000, maxDistance = 128, maxDrop = 3, fallPolicy = {}, bridgeBudget = 0, bridgeBlock = 'minecraft:cobblestone', canDig = () => false, canPlace = () => true, allowPartial = false, adaptive = false, signal }) {
  signal?.throwIfAborted();
  if(typeof adaptive!=='boolean')throw new TypeError('adaptive must be boolean.');
  if (!point(start) || !point(goal) || typeof getBlock !== 'function' || typeof canDig !== 'function' || typeof canPlace !== 'function') throw new Error("Route: integers are required start/goal and getBlock/canDig/canPlace.");
  if(goals!==undefined&&(!Array.isArray(goals)||!goals.length||goals.length>128||goals.some(p=>!point(p))))throw new Error('Route goals: 1–128 integer positions.');
  const destinations=goals?[...new Map(goals.map(p=>[key(p),{...p}])).values()]:[goal];
  for (const [n, value, min, max] of [['range', range, 0, 16], ['maxNodes', maxNodes, 1, 100000], ['maxDistance', maxDistance, 1, 512], ['maxDrop', maxDrop, 1, 32], ['bridgeBudget', bridgeBudget, 0, 256]]) if (!Number.isInteger(value) || value < min || value > max) throw new Error(`${n}: ${min}–${max}.`);
  if (typeof bridgeBlock !== 'string' || !/^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(bridgeBlock)) throw new Error('bridgeBlock: namespace:id.');
  if (typeof allowPartial !== 'boolean') throw new Error('allowPartial: boolean.');
  const unknown = new Map(), cache = new Map(), signatures = new WeakMap();
  let changes = null, copied = false, excavated = 0;
  const emptyBlock = {name:'air',boundingBox:'empty',shapes:[]};
  const change = (p, block) => { if (!copied) { changes = new Map(changes); copied = true; } changes.set(key(p), block); };
  const stateKey = (p, used, damage, edits, digs) => {
    if (edits && !signatures.has(edits)) signatures.set(edits,[...edits].map(([k,b])=>k+'='+b.name).sort().join(';'));
    return `${key(p)}/${used}/${damage}/${digs}/${edits?signatures.get(edits):''}`;
  };
  const read = p => { const k = key(p); if (changes?.has(k)) return changes.get(k); if (!cache.has(k)) cache.set(k, getBlock(p) || null); const b = cache.get(k); if (!b && unknown.size < 64) unknown.set(k, p); return b; };
  const air = p => isAir(read(p));
  const excavate = (cell, steps) => {
    const b = read(cell);
    if (isAir(b)) return 0;
    if (!b || isHazard(b) || b.diggable === false || excavated >= 32 || !canDig(b, cell)) return null;
    const neighbors = [...directions.map(([x, z]) => ({ x: cell.x + x, y: cell.y, z: cell.z + z })), { ...cell, y: cell.y + 1 }];
    if (neighbors.some(q => { const v = read(q); return !v || isHazard(v) || /(?:sand|gravel|concrete_powder|anvil|dripstone)$/.test(v.name || v.id); })) return null;
    steps.push({ kind: 'dig', position: cell, expected: b.name || b.id }); change(cell,emptyBlock); excavated++; return 5 + Math.max(0, b.hardness || 0);
  };
  // The server can place the player inside the destination opening. Only
  // the start volume gets this exception. Successors still exclude portals.
  const head={...start,y:start.y+1},base={...start,y:start.y-1};
  const matches=(p,name)=>{const b=read(p),id=b?.name||b?.id;return id===name||id==='minecraft:'+name;};
  const arrival=matches(start,'nether_portal')&&matches(head,'nether_portal')&&matches(base,'obsidian');
  const fromBed=bedOffset(read(base));
  if ((!arrival&&(!air(start)||!air(head))) || !(isFullBlock(read(base))||soulSandOffset(read(base))||fromBed||stairRise(read(base))) || !volumeClearance({position:{x:start.x+.5,y:start.y,z:start.z+.5},getBlock:read}).clear) return {
    status: 'blocked', reason: "Start cell is not confirmed clear and supported.", steps: [], visited: 0, unknown: [...unknown.values()],
    failure: { code: 'START_UNSUPPORTED', evidence: { complete: unknown.size === 0,
      facts: { position: key(start), navigationMode: 'ground', ...Object.fromEntries([...cache].map(([cell, block]) => ['block:' + cell, blockEvidenceValue(block)])) } } }
  };
  const heuristic = p => {
    let estimate=Infinity;
    for(const g of destinations){
      const dx=Math.max(0,Math.abs(p.x-g.x)-range),dz=Math.max(0,Math.abs(p.z-g.z)-range);
      const dy=Math.max(0,Math.abs(p.y-g.y)-range);
      const horizontal=Math.max(dx,dz)+(Math.SQRT2-1)*Math.min(dx,dz);
      // Jumps climb one cell. Every descent needs at least one horizontal step.
      const verticalMoves=p.y<g.y?dy:Math.ceil(dy/maxDrop);
      estimate=Math.min(estimate,Math.max(horizontal,verticalMoves)+dy*.3);
    }
    return estimate;
  };
  const open=new Heap(), progress=adaptive?new Heap(closer):null, best=new Map();
  let order=0,visited=0,incumbent=null;
  const enqueue = node=>{
    node.h=heuristic(node.p);node.f=node.g+node.h;
    node.score=Math.round(node.f*1e8);node.order=order++;
    open.push(node);progress?.push(node);
    return node;
  };
  const first=enqueue({p:{...start},g:0,used:0,damage:0,edits:null,excavated:0,parent:null,steps:[]});
  best.set(stateKey(start,0,0,null,0), 0);
  let partial = null;
  const finish = (node, isPartial = false) => {
    const sections = []; let cursor = node; while (cursor.parent) { sections.push(cursor.steps); cursor = cursor.parent; }
    const selectedGoal=destinations.find(g=>Math.max(Math.abs(node.p.x-g.x),Math.abs(node.p.y-g.y),Math.abs(node.p.z-g.z))<=range);
    return { status: 'planned', reason: isPartial ? "Sub-site by observed blocks; Target not yet achieved." : "Routes through known blocks.", partial:isPartial, target:{...node.p}, ...(goals?{selectedGoal:selectedGoal?{...selectedGoal}:null,goalCount:destinations.length}:{}),steps:sections.reverse().flat(), visited, cost:node.g, fallDamage:node.damage, bridgeUsed:node.used, unknown:[...unknown.values()] };
  };
  const heights = [0, 1, ...Array.from({ length: maxDrop }, (_, i) => -i - 1)];
  while (open.values.length && visited < maxNodes) {
    yield visited;
    signal?.throwIfAborted();
    // One in five expansions can find a complete fallback through expensive terrain.
    // Both queues use the same collision model, edited voxels, costs and node budget.
    const seek=progress?.values.length && !incumbent && visited%5===4;
    const node=seek?progress.pop():open.pop();
    if(node.expanded||node.g!==best.get(stateKey(node.p,node.used,node.damage,node.edits,node.excavated)))continue;
    if(!seek&&incumbent&&node.f>=incumbent.g-1e-9)return finish(incumbent);
    node.expanded=true;
    visited++;
    if(node.h===0){
      if(!seek)return finish(node);
      incumbent=node;
      continue;
    }
    if (allowPartial && node.h <= first.h - 2 && (!partial || node.h+node.g*.1 < partial.h+partial.g*.1)) partial=node;
    for (const [dx, dz] of directions) for (const dy of dx && dz ? [0] : heights) {
      changes = node.edits; copied = false; excavated = node.excavated;
      const p = { x: node.p.x + dx, y: node.p.y + dy, z: node.p.z + dz };
      // A bed is a possible spawn surface, never a general route floor.
      if(fromBed&&node===first&&(dy>0||dy< -1||dx&&dz||!isFullBlock(read({...p,y:p.y-1}))))continue;
      // Drops are ordered shallowest first. Every deeper landing needs this
      // same shaft, and only the single-step descent may excavate it.
      if (dy < -1 && !air({ ...p, y: p.y + 1 })) break;
      if(occupied(p))continue;
      const diagonal=dx!==0&&dz!==0;
      // The steering corridor assumes full-height support at both ends of a diagonal.
      if(diagonal&&(dy!==0||!isFullBlock(read({...node.p,y:node.p.y-1}))||!isFullBlock(read({...p,y:p.y-1}))||[{x:node.p.x+dx,y:node.p.y,z:node.p.z},{x:node.p.x,y:node.p.y,z:node.p.z+dz}].some(q=>occupied(q)||!air(q)||!air({...q,y:q.y+1})||!isFullBlock(read({...q,y:q.y-1})))))continue;
      if (Math.max(Math.abs(p.x - start.x), Math.abs(p.z - start.z), Math.abs(p.y - start.y)) > maxDistance) continue;
      const floor = { ...p, y: p.y - 1 }, head = { ...p, y: p.y + 1 }, steps = []; let cost = (diagonal?Math.SQRT2:1) + Math.abs(dy) * 0.3, used = node.used, safe = true;
      // A one-block staircase can clear headroom without touching either support.
      // Larger falls must already have a clear shaft; excavation never digs blindly downward.
      if (dy > 0) { const extra = excavate({ ...node.p, y: node.p.y + 2 }, steps); if (extra === null) continue; cost += extra; }
      for (let y = p.y; y <= Math.max(p.y + 1, node.p.y + 1); y++) {
        const cell = { ...p, y }, b = read(cell);
        if (isAir(b)) continue;
        const extra = dy < -1 || diagonal ? null : excavate(cell, steps);
        if (extra === null) { safe = false; break; } cost += extra;
      }
      if (!safe) continue;
      const offset=soulSandOffset(read(floor));
      const fromGround=read({...node.p,y:node.p.y-1}),ground=read(floor);
      if((fromGround?.name?.endsWith('_stairs')||ground?.name?.endsWith('_stairs'))&&
        (!stairEdge(fromGround,ground,dx,dy,dz)||!isFullBlock(ground)&&!stairRise(ground)))continue;
      if (!isFullBlock(ground)&&!offset&&!stairRise(ground)) {
        if (dy !== 0 || !isAir(read(floor)) || used >= bridgeBudget || !canPlace(floor)) continue;
        steps.push({ kind: 'bridge', position: floor, block: bridgeBlock }); used++; cost += 8;
        change(floor,{name:bridgeBlock,boundingBox:'block',shapes:[[0,0,0,1,1,1]],diggable:false});
      }
      let fall,damage=node.damage;
      if(dy<0){fall=assessFall({...fallPolicy,height:-dy+offset,health:(fallPolicy.health??20)-damage,landing:read(floor)});if(!fall.allowed)continue;damage+=fall.estimatedDamage;cost+=fall.estimatedDamage*4;}
      steps.push({ kind: dy === 1 ? 'jump' : dy < 0 ? 'drop' : 'walk', position: p,...(fall?{fall}: {}) });
      const learned=edgeCost(node.p,p,steps.at(-1).kind);
      if(!Number.isFinite(learned)||learned<0||learned>1000)throw new Error("edgeCost must return the number 0–1000.");
      cost+=learned;
      const g = node.g + cost, id = stateKey(p,used,damage,changes,excavated);
      if (g >= (best.get(id) ?? Infinity)-1e-9 || incumbent && g>=incumbent.g) continue;
      best.set(id, g); enqueue({ p, g, used, damage, edits:changes, excavated, parent: node, steps });
    }
  }
  if (incumbent) return {...finish(incumbent),budgetFallback:visited>=maxNodes};
  if (partial) return finish(partial, true);
  return { status: 'blocked', reason: visited >= maxNodes ? "The route search budget has been exhausted." : "No route through observed terrain under the current rules.", steps: [], visited, unknown: [...unknown.values()], failure: {code: visited >= maxNodes ? 'SEARCH_BUDGET' : 'NO_PATH'} };
}

/** Synchronous API for small offline searches. */
export function planRoute(options) {
  const search = routeSearch(options);
  let step;
  do { step = search.next(); } while (!step.done);
  return step.value;
}

export function readRouteWorld(world) {
  const view = world.createReadView?.();
  return { getBlock: view ? view.blockAt : p => world.blockAt(p), getRevision: view ? view.isCurrent : () => world.revision };
}

/** Same A* with bounded slices so sockets, physics and other agents can run. */
export async function planRouteAsync(options, { sliceMs = 2, nodesPerSlice = 64, getRevision, scheduler = navigationScheduler } = {}) {
  if (!Number.isFinite(sliceMs) || sliceMs < .5 || sliceMs > 10 || !Number.isInteger(nodesPerSlice) || nodesPerSlice < 1 || nodesPerSlice > 256 || getRevision !== undefined && typeof getRevision !== 'function') throw new Error("Search: sliceMs 0.5–10, nodesPerSlice 1–256, getRevision — function.");
  options.signal?.throwIfAborted();
  if (!scheduler || typeof scheduler.submit !== 'function') throw new Error("Requires scheduler with submit().");
  const revision = getRevision?.();
  return scheduler.submit(routeSearch(options), { signal: options.signal, sliceMs, nodesPerSlice,
    validate() { if (getRevision && getRevision() !== revision) throw new OMActionError('STALE_WORLD', "The world changed in the search for a route; replanning is required."); }
  });
}

/** One shared A* frontier and node budget for every candidate, rather than N searches. */
export function planRouteToAny({goals,...options}) {
  return planRoute({...options,goals,goal:goals?.[0]});
}
export function planRouteToAnyAsync({goals,...options},scheduling) {
  return planRouteAsync({...options,goals,goal:goals?.[0]},scheduling);
}
