import { setTimeout as delay } from 'node:timers/promises';
import { planRouteAsync, readRouteWorld, isAir, isFullBlock } from './navigation.js';
import {settleGround} from './movement.js';

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const floor = p => ({ x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z) });
const point = p => p && ['x', 'y', 'z'].every(k => Number.isFinite(p[k]) && Math.abs(p[k]) <= 30000000);

/** Follow observed drops; only authoritative inventory growth confirms collection. */
export async function executeCollect(c, args, signal, { navigate }) {
  if (typeof args.item !== 'string' || !/^(minecraft:)?[a-z0-9_]+$/.test(args.item)) throw new Error("collect: requires vanilla ID item.");
  const item = args.item.replace(/^minecraft:/, ''), before = args.beforeCount ?? c.inventory.count(item);
  const origin = { ...(args.origin || c.state.position) }, timeout = args.timeoutMs ?? 10000;
  if (!point(origin) || !Number.isInteger(before) || before < 0 || !Number.isInteger(timeout) || timeout < 100 || timeout > 30000) throw new Error("collect: Faulty parameters.");
  const until = Date.now() + timeout, picked = new AbortController(); let missingSince;
  const searchSignal = AbortSignal.any([signal, picked.signal, AbortSignal.timeout(timeout)]);
  const gained = () => c.inventory.count(item) - before;
  const confirmed = () => ({ ok: true, gained: gained(), serverConfirmed: true });
  const onInventory = () => { if (gained() > 0) picked.abort(); };
  // A failed endpoint is not a new approach on the next 50 ms poll. Retry it
  // after the drop, feet cell or observed terrain changes, or try another cell.
  const rejected = new Set(); let approachContext, exhaustedSince;
  c.on('inventory', onInventory);
  try {
    while (Date.now() < until) {
      signal.throwIfAborted();
      if (c.state.health <= 0 || c.state.status !== 'ready') throw new Error("Agent is unavailable.");
      if (gained() > 0) return confirmed();
      if(c.state.onGround&&c.state.velocity)await settleGround(c,signal);
      const entities = [...c.entities.values()];
      if (args.entityId !== undefined && !entities.some(e => String(e.id) === String(args.entityId))) {
        missingSince ??= Date.now();
        // Entity removal and inventory packets may arrive separately. Another player
        // collecting the drop is never recorded as our success.
        if (Date.now() - missingSince >= 250) throw new Error("The purpose is gone; Uncertified receipt of item.");
      } else missingSince = undefined;
      const drop = entities.filter(e => e.name === 'item' && e.item?.name === item && (args.entityId === undefined || String(e.id) === String(args.entityId)) && distance(e.position, origin) <= 16)
        .sort((a, b) => distance(a.position, c.state.position) - distance(b.position, c.state.position))[0];
      if (drop) {
        const base = floor(drop.position), candidates = [];
        const feet=floor(c.state.position),context=JSON.stringify([drop.id,base,feet,c.world.revision]);
        if(context!==approachContext){rejected.clear();approachContext=context;exhaustedSince=undefined;}
        for (let y = base.y - 2; y <= base.y; y++) for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
          const target = { x: base.x + dx, y, z: base.z + dz };
          if (isAir(c.world.blockAt(target)) && isAir(c.world.blockAt({ ...target, y: y + 1 })) && isFullBlock(c.world.blockAt({ ...target, y: y - 1 }))) candidates.push(target);
        }
        candidates.sort((a, b) => distance({ x: a.x + .5, y: a.y, z: a.z + .5 }, drop.position) - distance({ x: b.x + .5, y: b.y, z: b.z + .5 }, drop.position));
        for (const target of candidates) {
          const targetKey=`${target.x},${target.y},${target.z}`;
          if(rejected.has(targetKey))continue;
          let route; const view = readRouteWorld(c.world);
          try { route = await planRouteAsync({ start: floor(c.state.position), goal: target, getBlock: view.getBlock, maxDistance: 32, maxNodes: 3000, maxDrop: 2, signal: searchSignal }, { getRevision: view.getRevision }); }
          catch (error) { signal.throwIfAborted(); if (gained() > 0) return confirmed(); throw error; }
          if (route.status !== 'planned') {rejected.add(targetKey);continue;}
          const budget = Math.min(1500, until - Date.now()); if (budget <= 0) break;
          try { await navigate(c, { ...target, range: 0, bridge: false, maxDrop: 2 }, AbortSignal.any([signal, picked.signal, AbortSignal.timeout(budget)])); }
          catch { signal.throwIfAborted(); rejected.add(targetKey); }
          if (gained() > 0) return confirmed();
        // A newly broken log can still be under its pickup delay when we
        // arrive. Walking on to the next stand immediately loses the drop.
        const p=c.state.position,q=drop.position;
        if(!rejected.has(targetKey)&&Math.hypot(p.x-q.x,p.z-q.z)<=1.18&&q.y>=p.y-.4&&q.y<=p.y+1.9){
          c.stopMovement();
          const wait=Math.min(550,until-Date.now());
          if(wait>0){
            try{await delay(wait,undefined,{signal:AbortSignal.any([picked.signal,signal])});}
            catch(error){signal.throwIfAborted();if(!picked.signal.aborted)throw error;}
          }
          if(gained()>0)return confirmed();
        }
          // The first path can be temporarily occupied or can stop short of
          // pickup range. Do not let it starve the remaining valid approaches.
          rejected.add(targetKey);
        }
        // Give pickup packets and falling drops time to arrive. Once all approaches
        // are exhausted, yield to the mission until the local situation changes.
        if (args.entityId !== undefined && c.state.onGround) {
          exhaustedSince ??= Date.now();
          if (Date.now() - exhaustedSince >= 900 && gained() <= 0) throw new Error('All observed pickup approaches exhausted without an inventory update.');
        }
      } else exhaustedSince = undefined;
      await delay(Math.max(0, Math.min(50, until - Date.now())), undefined, { signal });
    }
    signal.throwIfAborted();
    if (gained() > 0) return confirmed();
    throw new Error("Pickup was not confirmed by an inventory update.");
  } finally { c.off('inventory', onInventory); c.stopMovement(); }
}
