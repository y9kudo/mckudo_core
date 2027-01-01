import { setTimeout as delay } from 'node:timers/promises';
import { planRouteToAnyAsync, readRouteWorld, isAir, isFullBlock } from './navigation.js';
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
  // Keep attempted endpoints for this drop even as the player walks.
  // Otherwise a pair of valid stands can alternate until the timeout.
  const rejected=new Set();let approachContext,exhaustedSince,blockedView;
  const cellKey=p=>p.x+','+p.y+','+p.z;
  const near=drop=>{
    const p=c.state.position,q=drop.position;
    return Math.hypot(p.x-q.x,p.z-q.z)<=1.18&&q.y>=p.y-.4&&q.y<=p.y+1.9;
  };
  const waitForPickup=async()=>{
    c.stopMovement();
    const wait=Math.min(550,until-Date.now());
    if(wait<=0)return;
    try{await delay(wait,undefined,{signal:AbortSignal.any([picked.signal,signal])});}
    catch(error){signal.throwIfAborted();if(!picked.signal.aborted)throw error;}
  };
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
        const base=floor(drop.position),feet=floor(c.state.position);
        const context=drop.id+'/'+cellKey(base);
        if(context!==approachContext){
          rejected.clear();approachContext=context;exhaustedSince=blockedView=undefined;
        }
        // Fresh drops often have a pickup delay. Do not walk away from
        // a reachable item while the inventory packet is still pending.
        if(c.state.onGround&&!rejected.has(cellKey(feet))&&near(drop)){
          rejected.add(cellKey(feet));
          await waitForPickup();
          if(gained()>0)return confirmed();
          continue;
        }
        const candidates=[];
        for(let y=base.y-2;y<=base.y;y++)for(let dx=-1;dx<=1;dx++)for(let dz=-1;dz<=1;dz++){
          const target={x:base.x+dx,y,z:base.z+dz};
          if(rejected.has(cellKey(target)))continue;
          if(isAir(c.world.blockAt(target))&&isAir(c.world.blockAt({...target,y:y+1}))&&
             isFullBlock(c.world.blockAt({...target,y:y-1})))candidates.push(target);
        }
        // Use the same search budget for the whole drop. A failed search
        // is reusable only while its observed sections and start are valid.
        if(candidates.length&&!(blockedView?.current()&&blockedView.feet===cellKey(feet))){
          const view=readRouteWorld(c.world),revision=view.getRevision();
          let route;
          try{
            route=await planRouteToAnyAsync({start:feet,goals:candidates,getBlock:view.getBlock,
              maxDistance:32,maxNodes:3000,maxDrop:2,signal:searchSignal},{getRevision:view.getRevision});
          }catch(error){signal.throwIfAborted();if(gained()>0)return confirmed();throw error;}
          if(route.status==='planned'){
            const target=route.target,budget=Math.min(1500,until-Date.now());
            if(budget<=0)break;
            if(gained()>0)return confirmed();
            // The connection indexes entities by numeric ID, while
            // observations expose that ID as a string.
            const live=c.entities.get(drop.id)??c.entities.get(Number(drop.id));
            if(!live||live.name!=='item'||live.item?.name!==item||
               cellKey(floor(live.position))!==cellKey(base))continue;
            rejected.add(cellKey(target));blockedView=exhaustedSince=undefined;
            let arrived=true;
            try{
              await navigate(c,{...target,range:0,bridge:false,excavate:false,maxDrop:2},
                AbortSignal.any([signal,picked.signal,AbortSignal.timeout(budget)]));
            }catch{signal.throwIfAborted();arrived=false;}
            if(gained()>0)return confirmed();
            if(arrived&&near(live))await waitForPickup();
            if(gained()>0)return confirmed();
            continue;
          }
          blockedView={feet:cellKey(feet),current:()=>view.getRevision()===revision};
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
