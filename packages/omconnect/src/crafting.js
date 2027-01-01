import { isAir, isFullBlock } from './navigation.js';
import {routeCanDig} from './movement.js';
import {workstationAlcoves} from './station-site.js';
import {editDecision} from './protection.js';
import {OMActionError} from './failures.js';
import {JAVA_RELEASE_PROTOCOLS} from './java-route.js';
import {setTimeout as delay} from 'node:timers/promises';

const EMPTY = { itemCount: 0 };
const id = value => {
  if (typeof value !== 'string' || !/^(minecraft:)?[a-z0-9_]+$/.test(value)) throw new Error("Requires vanilla ID item.");
  return value.replace(/^minecraft:/, '');
};
const integer = (value, min, max, field) => { if (!Number.isInteger(value) || value < min || value > max) throw new Error(`${field}: ${min}–${max}.`); return value; };
const live = (c, signal) => { signal?.throwIfAborted(); if (c.state.health <= 0 || c.state.status !== 'ready') throw new Error("Agent is unavailable."); };
const plain = p => ({ x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z) });
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const same = (a, b) => JSON.stringify(a?.raw || null) === JSON.stringify(b?.raw || null);
const quantity = slot => slot?.count || 0;
// These vanilla recipes explicitly accept the planks tag. A block class alone is
// never sufficient to substitute ingredients in a species-specific recipe.
const mixedPlankOutputs = new Set(['crafting_table', 'stick', 'chest', 'barrel', 'shield', 'wooden_pickaxe', 'wooden_axe', 'wooden_sword', 'wooden_shovel', 'wooden_hoe', 'bookshelf', 'piston', 'tripwire_hook', 'loom', 'cartography_table', 'fletching_table', 'smithing_table', 'beehive', 'chiseled_bookshelf']);
const stoneMaterials = new Set(['cobblestone', 'blackstone', 'cobbled_deepslate']);

/** Return executable static recipes from the installed, version-pinned registry. */
export function craftingRecipes(registry, item, book) {
  item = id(item); const output = registry.itemsByName[item];
  if (!output) throw new Error(`Unknown item ${item}.`);
  if(book&&!book.received)return [];
  if(book?.received)return book.recipesFor(item).filter(r=>r.executable&&r.type.startsWith('minecraft:crafting_')).map(r=>({item,count:r.output.count,table:Boolean(r.station),cells:r.cells.map(c=>({...c,choices:c.choices.map(n=>n.replace(/^minecraft:/,''))}))}));
  const recipes = [];
  for (const recipe of registry.recipes[output.id] || []) {
    if (recipe.outShape || recipe.outIngredients || !recipe.result || recipe.result.id !== output.id) continue;
    const shape = recipe.inShape || [recipe.ingredients || []], shaped = Boolean(recipe.inShape);
    const width = shaped ? Math.max(...shape.map(r => r.length)) : shape[0].length <= 4 ? 2 : 3;
    const height = shaped ? shape.length : Math.ceil(shape[0].length / width);
    if (width > 3 || height > 3 || !width || !height) continue;
    const cells = [], source = shaped ? shape.flatMap((row, y) => row.map((value, x) => ({ value, x, y }))) : shape[0].map((value, n) => ({ value, x: n % width, y: Math.floor(n / width) }));
    let supported = true;
    for (const { value, x, y } of source) {
      const numeric = typeof value === 'object' && value !== null ? value.id : value;
      if (numeric == null || numeric < 0) continue;
      const name = registry.items[numeric]?.name;
      if (!name || /_bucket$/.test(name) || name === 'honey_bottle' || typeof value === 'object' && (value.count ?? 1) !== 1) { supported = false; break; }
      let choices = [name];
      if ((mixedPlankOutputs.has(item)||item.endsWith('_bed')) && name.endsWith('_planks')) choices = registry.itemsArray.filter(i => i.name.endsWith('_planks')).map(i => i.name);
      if ((item === 'furnace' || /^stone_(pickaxe|axe|shovel|hoe|sword)$/.test(item)) && stoneMaterials.has(name)) choices = [...stoneMaterials].filter(n => registry.itemsByName[n]);
      cells.push({ x, y, choices });
    }
    if (supported && cells.length) recipes.push({ item, count: recipe.result.count, width, height, table: width > 2 || height > 2, cells });
  }
  return recipes.filter((r, n, all) => all.findIndex(v => JSON.stringify(v) === JSON.stringify(r)) === n);
}

/** Select alternatives per slot while respecting every already reserved item. */
export function chooseCraftingRecipe(registry, item, inventory, { ingredients, recipeBook } = {}) {
  const available = Object.fromEntries(Object.entries(inventory).map(([name, n]) => [id(name), n]));
  let allowed;
  if (ingredients !== undefined) {
    if (!ingredients || typeof ingredients !== 'object' || Array.isArray(ingredients)) throw new Error("ingredients: map of items and quantities.");
    allowed = Object.fromEntries(Object.entries(ingredients).map(([name, n]) => [id(name), integer(n, 1, 64, 'ingredients')]));
  }
  for (const recipe of craftingRecipes(registry, item,recipeBook).sort((a, b) => Number(a.table) - Number(b.table) || b.count - a.count)) {
    const remaining = { ...available }, limits = allowed && { ...allowed }, selected = [];
    for (const cell of [...recipe.cells].sort((a, b) => a.choices.length - b.choices.length)) {
      const choice = cell.choices.filter(n => remaining[n] > 0 && (!limits || limits[n] > 0)).sort((a, b) => remaining[b] - remaining[a])[0];
      if (!choice) break;
      remaining[choice]--; if (limits) limits[choice]--; selected.push({ x: cell.x, y: cell.y, item: choice });
    }
    if (selected.length === recipe.cells.length) return { ...recipe, cells: selected };
  }
  return null;
}

export function menu(c, window = null) {
  const assert = () => { if (window ? c.containers.current !== window || !window.ready : c.containers.current) throw new Error("Server closed or replaced the window."); };
  return { id: window?.id || 0, assert, slots: () => { assert(); return window ? window.slots : c.inventory.slots; },
    revision: () => window ? c.containers.revision : c.inventory.revision,
    event: window ? 'container' : 'inventory', playerStart: window ? window.topSlots ?? window.storageSlots : 9 };
}

export async function click(c, m, slot, button, mode, signal, confirmed) {
  live(c, signal); m.assert(); const revision = m.revision();
  // Vanilla assumes client prediction for normal clicks. Deliberately mismatched
  // state requests a complete authoritative response, including the cursor.
  const oldClicks=c.route?.mode==='viaproxy' && JAVA_RELEASE_PROTOCOLS[c.route.version]<755;
  c.write('window_click', { windowId: m.id, stateId: -1, slot, mouseButton: button, mode, changedSlots: [], cursorItem: oldClicks?c.inventory.cursor?.raw??EMPTY:EMPTY });
  await c.waitFor(() => { m.assert(); return m.revision() > revision && confirmed(); }, { signal, event: m.event, timeoutMs: 4000 });
}

async function moveOne(c, m, source, target, signal) {
  if (c.inventory.cursor) throw new Error("Cursor is busy: need a confirmed empty cruising system.");
  const original = m.slots()[source], previous = m.slots()[target];
  if (!original || previous && previous.name !== original.name) throw new Error("The ingredients have changed.");
  await click(c, m, source, 0, 0, signal, () => !m.slots()[source] && same(c.inventory.cursor, original));
  await click(c, m, target, 1, 0, signal, () => m.slots()[target]?.name === original.name && quantity(m.slots()[target]) === quantity(previous) + 1 && quantity(c.inventory.cursor) === original.count - 1);
  if (c.inventory.cursor) await click(c, m, source, 0, 0, signal, () => !c.inventory.cursor && m.slots()[source]?.name === original.name && quantity(m.slots()[source]) === original.count - 1);
}

async function withdraw(c, m, slot, signal) {
  const source = m.slots()[slot]; if (!source) return;
  if (c.containers.capacity(source) < source.count) throw new Error("There is not enough room for results in the inventory.");
  const before = c.inventory.count(source.name);
  await click(c, m, slot, 0, 1, signal, () => !m.slots()[slot] && c.inventory.count(source.name) >= before + source.count && !c.inventory.cursor);
}

export async function closeMenu(c, window, signal) {
  if (!window) return;
  try { if (c.client?.state === 'play') c.write('close_window', { windowId: window.id }); }
  finally { c.containers.close(window.id); c.containerRequest = false; }
  // Closing returns the crafting grid and carried stack on the server. Request
  // inventory 0 afterwards so cancellation cannot leave a fabricated local state.
  if (c.client?.state === 'play' && c.state.health > 0) {
    if (signal?.aborted) c.write('window_click', { windowId: 0, stateId: -1, slot: -999, mouseButton: 0, mode: 0, changedSlots: [], cursorItem: EMPTY });
    else { const m = menu(c); await click(c, m, -999, 0, 0, signal, () => !c.inventory.cursor); }
  }
}

async function openStation(c, station, position, signal, runtime, checkAdjacent) {
  if (c.containers.current || c.inventory.cursor) throw new Error("Close the window and clear the cursor first.");
  if(checkAdjacent)checkAdjacent();
  else await runtime.approach(c, position, signal);
  if (c.world.blockAt(position)?.name !== station) throw new Error("Workstation changed.");
  c.stopMovement(); c.lookAt({ x: position.x + .5, y: position.y + .5, z: position.z + .5 });
  await c.waitForLook?.({ signal }); c.containerRequest = true;
  try {
    checkAdjacent?.();
    c.write('block_place', { hand: 0, location: position, direction: 1, cursorX: .5, cursorY: .5, cursorZ: .5, insideBlock: false, sequence: ++c.sequence });
    await c.waitFor(() => c.containers.current?.ready === true, { signal, event: 'container', timeoutMs: 4000 });
    const window = c.containers.current, expected = {crafting_table:12,furnace:14,smithing_table:21,brewing_stand:11}[station];
    if (window.type !== expected) throw new Error("Another work station opened.");
    return window;
  } catch (error) { await closeMenu(c, c.containers.current, signal).catch(() => {}); c.containerRequest = false; throw error; }
}

/** count is new output items; times is the legacy recipe-repetition API. */
export async function craft(c, args, signal, runtime) {
  const item = id(args.item), requested = integer(args.count ?? 1, 1, 256, 'craft.count');
  if (args.times !== undefined) { integer(args.times, 1, 64, 'craft.times'); if (args.count !== undefined) throw new Error("Specify count or times, Not both."); }
  if (c.containers.current || c.inventory.cursor) throw new Error("Close the window and clear the craft.");
  let completed = 0, produced = 0, window;
  try {
    while (args.times !== undefined ? completed < args.times : produced < requested) {
      live(c, signal);
      let recipe = chooseCraftingRecipe(c.registry, item, c.inventory.snapshot(), {...args,recipeBook:c.recipeBook});
      if (!recipe) throw new Error(`Insufficient ingredients or no supported recipe ${item}.`);
      if (recipe.table && !window) {
        const station = await ensureStation(c, { station: 'crafting_table', gather: args.gather !== false, localOnly:args.localOnly }, signal, runtime);
        // Making a missing station may have consumed some of the same planks.
        recipe = chooseCraftingRecipe(c.registry, item, c.inventory.snapshot(), {...args,recipeBook:c.recipeBook});
        if (!recipe) throw new Error(`After the station is prepared, there are no ingredients ${item}.`);
        window = await openStation(c, 'crafting_table', station.position, signal, runtime);
      }
      const m = menu(c, window), gridSize = window ? 9 : 4, width = window ? 3 : 2;
      if(c.versionProfile?.experimental&&c.registry.version.version<755)c.legacyCraftExpectation={item,recipe,windowId:m.id};
      if (m.slots().slice(0, gridSize + 1).some(Boolean)) throw new Error("Craft grid's busy; No other items are spent.");
      const expected = { name: item, count: recipe.count, raw: { components: [], removeComponents: [] } };
      if (c.containers.capacity(expected) < recipe.count) throw new Error("Not enough space for craft result.");
      // Pre-state-ID servers do not acknowledge the predicted cursor for each
      // modern click. Let the server fill one recipe, then verify every result.
      const legacyBook=c.route?.mode==='viaproxy' && JAVA_RELEASE_PROTOCOLS[c.route.version]<756;
      const bookRecipe=legacyBook&&!args.ingredients&&c.recipeBook.recipesFor(item).find(r=>
        r.executable && r.output.count===recipe.count && r.cells.length===recipe.cells.length &&
        r.cells.every(cell=>recipe.cells.some(chosen=>cell.x===chosen.x&&cell.y===chosen.y&&cell.choices.includes('minecraft:'+chosen.item))));
      if(bookRecipe?.id && !c.recipeBook.versionCatalog){
        // Recipe unlocks can arrive after the slot update which established
        // the ingredient count. Give the legacy recipe book its next tick.
        if(JAVA_RELEASE_PROTOCOLS[c.route.version]<755)await delay(200,undefined,{signal});
        live(c,signal);m.assert();
        c.write('craft_recipe_request',{windowId:m.id,recipe:bookRecipe.id,makeAll:false});
        // Old servers can announce slot 0 before the ingredient transfer.
        // Wait until the grid itself is populated before taking the result.
        await c.waitFor(()=>m.slots().slice(1,gridSize+1).filter(Boolean).length===recipe.cells.length,
          {signal,event:m.event,timeoutMs:4000});
      }else for (const cell of recipe.cells) {
        const source = m.slots().findIndex((s, n) => n >= m.playerStart && n < m.playerStart + 36 && s?.name === cell.item);
        if (source < 0) throw new Error(`The ingredient is gone ${cell.item}.`);
        await moveOne(c, m, source, 1 + cell.y * width + cell.x, signal);
      }
      await c.waitFor(() => m.slots()[0]?.name === item && m.slots()[0]?.count === recipe.count, { signal, event: m.event, timeoutMs: 4000 });
      const before = c.inventory.count(item);
      const complete=()=>c.inventory.count(item)>=before+recipe.count&&m.slots().slice(0,gridSize+1).every(s=>!s)&&!c.inventory.cursor;
      if(legacyBook&&JAVA_RELEASE_PROTOCOLS[c.route.version]<755){
        const cap=c.registry.itemsByName[item].stackSize;
        const dest=m.slots().findIndex((s,i)=>i>=m.playerStart&&i<m.playerStart+36&&s?.name===item&&s.count+recipe.count<=cap);
        const hotbar=m.slots().findIndex((s,i)=>i>=m.playerStart+27&&i<m.playerStart+36&&!s);
        const to=dest>=0?dest:hotbar>=0?hotbar:m.slots().findIndex((s,i)=>i>=m.playerStart&&i<m.playerStart+36&&!s);
        if(to<0)throw new Error('No single destination for the legacy recipe result.');
        const result=m.slots()[0];
        await click(c,m,0,0,0,signal,()=>m.slots().slice(0,gridSize+1).every(s=>!s));
        if(c.inventory.cursor&&!same(c.inventory.cursor,result))throw new Error('Legacy recipe output changed.');
        m.assert();live(c,signal);
        c.write('window_click',{windowId:m.id,stateId:-1,slot:to,mouseButton:0,mode:0,changedSlots:[],cursorItem:result.raw});
        await c.waitFor(complete,{signal,event:m.event,timeoutMs:4000});
      }else await click(c,m,0,0,1,signal,complete);
      produced += c.inventory.count(item) - before; completed++;
      c.legacyCraftExpectation=null;
    }
    return { ok: true, serverConfirmed: true, item: 'minecraft:' + item, produced, times: completed };
  } finally {
    c.legacyCraftExpectation=null;
    if (window) await closeMenu(c, window, signal);
    else if (c.client?.state === 'play' && (c.inventory.cursor || c.inventory.slots.slice(1, 5).some(Boolean))) {
      // Vanilla closing inventory zero returns its grid/cursor without discards.
      c.write('close_window', { windowId: 0 });
      c.write('window_click', { windowId: 0, stateId: -1, slot: -999, mouseButton: 0, mode: 0, changedSlots: [], cursorItem: EMPTY });
    }
  }
}

export async function ensurePlanks(c, count, signal, runtime, localOnly=false) {
  const total = () => c.inventory.items().filter(s => s.name.endsWith('_planks')).reduce((n, s) => n + s.count, 0);
  for (let attempt = 0; total() < count && attempt < 16; attempt++) {
    let log = c.inventory.items().find(s => /(_log|_stem)$/.test(s.name));
    if (!log) { await runtime.run(c, { skill: 'gather', args: { block: '#logs', count: 1, ...(localOnly?{localOnly:true}:{}) } }, signal); log = c.inventory.items().find(s => /(_log|_stem)$/.test(s.name)); }
    if (!log) throw new Error("Mining did not bring wood.");
    const output = c.registry.itemsArray.find(i => i.name.endsWith('_planks') && craftingRecipes(c.registry, i.name).some(r => r.cells.some(cell => cell.choices.includes(log.name))));
    if (!output) throw new Error(`No recipe for the board from ${log.name}.`);
    await craft(c, { item: output.name, count: 1 }, signal, runtime);
  }
  if (total() < count) throw new Error("The board budget has been exhausted.");
}

/** Reuse a reachable station; otherwise gather, craft and place one nearby. */
export async function ensureStation(c, args, signal, runtime) {
  const station = id(args.station || args.item), gather = args.gather !== false;
  if (!['crafting_table', 'furnace','smithing_table','brewing_stand'].includes(station)) throw new Error("Unknown work station.");
  live(c, signal);
  const localOnly=args.localOnly===true;
  const found = await c.world.findBlocks({ names: [station], position: c.state.position, radius: localOnly?8:64, count: 12, signal });
  const local=[],distant=[];
  for(const {position} of found.blocks){
    if(Math.abs(position.y-c.state.position.y)>4)continue;
    // On long trips the last furnace can still be in loaded chunks even
    // after the agent has packed a replacement for the next stop.
    const defer=c.inventory.count(station)>0&&distance(position,c.state.position)>8;
    (defer?distant:local).push(position);
  }
  async function reuse(positions){
    for(const position of positions){
      if(station==='furnace'&&busyFurnaces.get(c)?.get(furnaceLocation(c,position))>Date.now())continue;
      try{
        await runtime.approach(c,position,signal);
        return {ok:true,station:'minecraft:'+station,position,created:false};
      }catch{signal?.throwIfAborted();}
    }
  }
  const nearby=await reuse(local);
  if(nearby)return nearby;
  if (!c.inventory.count(station)) {
    if (gather && station === 'crafting_table') await ensurePlanks(c, 4, signal, runtime,localOnly);
    if (gather && station === 'furnace') {
      await ensureStation(c, { station: 'crafting_table',localOnly }, signal, runtime);
      if (!c.inventory.items().some(i => /^(wooden|stone|iron|golden|diamond|netherite)_pickaxe$/.test(i.name))) {
        await ensurePlanks(c, 5, signal, runtime,localOnly);
        if (c.inventory.count('stick') < 2) await craft(c, { item: 'stick', count: 2 }, signal, runtime);
        await craft(c, { item: 'wooden_pickaxe', count: 1,localOnly }, signal, runtime);
      }
      const stone = () => c.inventory.items().filter(i => stoneMaterials.has(i.name)).reduce((n, s) => n + s.count, 0);
      for (let attempts = 0; stone() < 8 && attempts < 8; attempts++) await runtime.run(c, { skill: 'gather', args: { block: 'stone', item: 'cobblestone', count: 1, ...(localOnly?{localOnly:true}:{}) } }, signal);
    }
    if (!gather && !chooseCraftingRecipe(c.registry,station,c.inventory.snapshot(),{recipeBook:c.recipeBook})) {
      throw new OMActionError('INSUFFICIENT_RESOURCES',`No usable ${station} or ingredients for a replacement.`,
        {complete:false,facts:{missingStation:'minecraft:'+station}});
    }
    await craft(c, { item: station, count: 1, gather, localOnly }, signal, runtime);
  }
  const origin = plain(c.state.position), positions = [];
  for (let y = origin.y - 1; y <= origin.y + 1; y++) for (let x = origin.x - 3; x <= origin.x + 3; x++) for (let z = origin.z - 3; z <= origin.z + 3; z++) {
    const p = { x, y, z };
    if (x === origin.x && z === origin.z || !isAir(c.world.blockAt(p)) || !isFullBlock(c.world.blockAt({ ...p, y: y - 1 }))) continue;
    if ([...c.entities.values()].some(e => e.position && distance(e.position, { x: x + .5, y, z: z + .5 }) < 1.2)) continue;
    positions.push(p);
  }
  positions.sort((a, b) => distance(a, c.state.position) - distance(b, c.state.position)); let lastError;
  for (const position of positions) {
    try {
      await runtime.run(c, { skill: 'place', args: { block: station, ...position } }, signal);
      return { ok: true, serverConfirmed: true, station: 'minecraft:' + station, position, created: true };
    } catch (error) { signal?.throwIfAborted(); lastError = error; if (!c.inventory.count(station)) throw error; }
  }
  const fallback=await reuse(distant);
  if(fallback)return fallback;
  // A staircase can have no free side cell at all. Open a verified natural
  // alcove instead of requesting the same impossible placement indefinitely.
  const alcoves=workstationAlcoves({position:c.state.position,getBlock:p=>c.world.blockAt(p),canDig:routeCanDig(c),
    occupied:p=>[...c.entities.values()].some(e=>e.position&&distance(e.position,{x:p.x+.5,y:p.y,z:p.z+.5})<1.2)});
  for(const site of alcoves){
    try{
      for(const position of site.dig){live(c,signal);await runtime.run(c,{skill:'dig',args:{...position}},signal);}
      await runtime.run(c,{skill:'place',args:{block:station,...site.position}},signal);
      return {ok:true,serverConfirmed:true,station:'minecraft:'+station,position:site.position,created:true};
    }catch(error){signal?.throwIfAborted();lastError=error;if(!c.inventory.count(station))throw error;}
  }
  throw lastError || new Error("No free safe place for a workstation.");
}

const smeltingInputs = {
  netherite_scrap:['ancient_debris'],
  iron_ingot: ['raw_iron', 'iron_ore', 'deepslate_iron_ore'], gold_ingot: ['raw_gold', 'gold_ore', 'deepslate_gold_ore', 'nether_gold_ore'], copper_ingot: ['raw_copper', 'copper_ore', 'deepslate_copper_ore'],
  stone: ['cobblestone'], smooth_stone: ['stone'], glass: ['sand', 'red_sand'], brick: ['clay_ball'], nether_brick: ['netherrack'],
  cooked_beef: ['beef'], cooked_porkchop: ['porkchop'], cooked_chicken: ['chicken'], cooked_mutton: ['mutton'], cooked_rabbit: ['rabbit'], cooked_cod: ['cod'], cooked_salmon: ['salmon'], baked_potato: ['potato'], dried_kelp: ['kelp'],
};
export function smeltingRecipe(registry, item) {
  item = id(item);
  const inputs = item === 'charcoal' ? registry.itemsArray.filter(i => /(_log|_wood|_stem|_hyphae)$/.test(i.name) && !/crimson|warped/.test(i.name)).map(i => i.name) : smeltingInputs[item];
  return inputs && registry.itemsByName[item] ? { item, inputs, ticks: 200 } : null;
}
export function fuelItems(item) { return /crimson|warped/.test(item) ? 0 : ['coal', 'charcoal'].includes(item) ? 8 : item === 'coal_block' ? 80 : /_(planks|log|wood)$/.test(item) ? 1.5 : item === 'stick' ? .5 : 0; }
const furnaceReservations = new Set();
// An interrupted batch can leave output behind. Do not assume it is ours,
// and do not let one occupied furnace monopolize every future station search.
const busyFurnaces = new WeakMap();
// At most one interrupted, fully staged batch per live client. Never
// serialize a claim to a container or infer it from output alone.
const interruptedBatches=new WeakMap();
function sameFurnace(c,ticket){
  const {dimension,position,connection,until}=ticket;
  if(Date.now()>until||c.connectionAbort!==connection||connection?.signal?.aborted||
    c.state.dimension!==dimension||!c.state.position||c.state.health<=0||
    distance(position,c.state.position)>12)return false;
  const b=c.world.blockAt(position);
  return b?.name==='furnace'&&c.protection?.owns?.(dimension,position,b)&&editDecision(c,'dig',position).allowed&&
    ![...c.entities.values()].some(e=>(e.kind==='player'||e.name==='player')&&
      (!e.position||distance(e.position,position)<16));
}
export function interruptedSmelt(c){
  const ticket=interruptedBatches.get(c);
  if(!ticket)return null;
  if(!sameFurnace(c,ticket)){interruptedBatches.delete(c);return null;}
  return {item:'minecraft:'+ticket.item,count:ticket.remaining,resume:true};
}
async function resumeSmelt(c,item,signal,runtime){
  const t=interruptedBatches.get(c);
  if(!interruptedSmelt(c)||t.item!==item||furnaceReservations.has(t.key))
    throw new Error('No verified interrupted furnace batch.');
  interruptedBatches.delete(c);
  furnaceReservations.add(t.key);
  let window;
  try{
    window=await openStation(c,'furnace',t.position,signal,runtime);
    const m=menu(c,window);
    const plainStack=(s,name)=>!s||s.name===name&&!s.raw?.nbtData&&
      !s.raw?.components?.length&&!s.raw?.removeComponents?.length;
    const check=()=>{
      const [input,fuel,output]=m.slots();
      if(!sameFurnace(c,t)||!plainStack(input,t.input)||!plainStack(fuel,t.fuel)||
        !plainStack(output,item)||quantity(input)+quantity(output)!==t.remaining||quantity(fuel)>t.fuelCount)
        throw new Error('Interrupted furnace contents or ownership changed.');
      return quantity(output)===t.remaining;
    };
    // An in-progress input and its output may arrive in separate packets.
    // Check the complete opening window and again immediately before taking.
    if(!check())await c.waitFor(()=>quantity(m.slots()[2])===t.remaining&&!m.slots()[0],
      {event:'container',signal,timeoutMs:t.remaining*11000+3000});
    live(c,signal);
    if(!check())throw new Error('Interrupted furnace contents changed.');
    const before=c.inventory.count(item);
    await withdraw(c,m,2,signal);
    if(c.inventory.count(item)-before!==t.remaining)throw new Error('Interrupted furnace output changed.');
    return {ok:true,serverConfirmed:true,item:'minecraft:'+item,produced:t.remaining,station:t.position,resumed:true};
  }finally{try{await closeMenu(c,window,signal);}finally{furnaceReservations.delete(t.key);}}
}
const furnaceLocation=(client,p)=>client.state.dimension+'/'+p.x+','+p.y+','+p.z;
function markBusy(client,position){
  const map=busyFurnaces.get(client)??new Map();
  map.set(furnaceLocation(client,position),Date.now()+180000);
  if(map.size>64)map.delete(map.keys().next().value);
  busyFurnaces.set(client,map);
}

/** Vanilla 1.21 smithing: keep server-produced components and confirm input consumption. */
export async function smith(c,args,signal,runtime){
  const item=id(args.item),output=item.replace(/^diamond_/,'netherite_');
  if(!/^diamond_(helmet|chestplate|leggings|boots|sword|pickaxe|axe|shovel|hoe)$/.test(item)||!c.registry.itemsByName[output])throw new Error("smith.item: Diamond equipment.");
  if(c.containers.current||c.inventory.cursor)throw new Error("First, clear the crutch and close the window.");
  if(!c.inventory.count(item)){
    const armor=c.inventory.slots.slice(5,9).find(i=>i?.name===item);
    if(armor){const m=menu(c);await click(c,m,armor.slot,0,1,signal,()=>!m.slots()[armor.slot]&&c.inventory.count(item)>0);}
  }
  const names=['netherite_upgrade_smithing_template',item,'netherite_ingot'];
  if(names.some(n=>!c.inventory.count(n)))throw new Error("Smithing requires a diamond item, netherite ingot and upgrade template.");
  const station=await ensureStation(c,{station:'smithing_table',gather:false},signal,runtime);let window;
  try{
    window=await openStation(c,'smithing_table',station.position,signal,runtime);const m=menu(c,window);
    if(m.slots().slice(0,4).some(Boolean))throw new Error("The desk is busy.");
    for(let slot=0;slot<3;slot++){
      const source=m.slots().findIndex((s,n)=>n>=m.playerStart&&n<m.playerStart+36&&s?.name===names[slot]);
      if(source<0)throw new Error("The improvement has gone missing.");await moveOne(c,m,source,slot,signal);
    }
    const base=structuredClone(m.slots()[1]);
    await c.waitFor(()=>m.slots()[3]?.name===output,{event:'container',signal,timeoutMs:4000});
    const result=structuredClone(m.slots()[3]);
    for(const component of base.raw.components||[]){
      if(!(result.raw.components||[]).some(r=>r.type===component.type&&JSON.stringify(r.data)===JSON.stringify(component.data)))throw new Error("The server changed the components of the subject with improvement; No result taken.");
    }
    const before=c.inventory.count(output);await withdraw(c,m,3,signal);
    await c.waitFor(()=>m.slots().slice(0,4).every(s=>!s)&&c.inventory.count(output)===before+1,{event:'container',signal,timeoutMs:4000});
    return {ok:true,serverConfirmed:true,item:'minecraft:'+output,produced:1,components:result.raw.components||[],station:station.position};
  }finally{await closeMenu(c,window,signal);}
}

export async function smelt(c, args, signal, runtime) {
  const item = id(args.item), count = integer(args.count ?? 1, 1, 64, 'smelt.count'), recipe = smeltingRecipe(c.registry, item);
  if (!recipe) throw new Error(`Smooth ${item} Not yet supported.`);
  if(args.resume===true)return resumeSmelt(c,item,signal,runtime);
  const input = args.input ? id(args.input) : recipe.inputs.find(n => c.inventory.count(n) >= count);
  if (!recipe.inputs.includes(input) || c.inventory.count(input) < count) throw new Error("Insufficient ingredients for smelting.");
  const fuel = args.fuel ? id(args.fuel) : c.inventory.items().filter(i => fuelItems(i.name) * i.count >= count).sort((a, b) => fuelItems(b.name) - fuelItems(a.name))[0]?.name;
  const fuelCount = args.fuelCount ?? Math.ceil(count / fuelItems(fuel || ''));
  if (!fuel || !fuelItems(fuel) || !Number.isInteger(fuelCount) || fuelCount < 1 || fuelCount > 64 || fuelItems(fuel) * fuelCount < count || c.inventory.count(fuel) < fuelCount + (fuel === input ? count : 0)) throw new Error("Fuel insufficient for the whole batch of smelting.");
  let station,checkAdjacent;
  if(args.campFurnace!==undefined){
    const position={...args.campFurnace},dimension=c.state.dimension;
    const claim={position,dimension,connection:c.connectionAbort,until:Date.now()+5000};
    checkAdjacent=()=>{
      live(c,signal);
      const p=c.state.position&&plain(c.state.position);
      if(!p||!c.state.onGround||dimension!=='minecraft:overworld'||count>3||
         ![position.x,position.y,position.z].every(Number.isInteger)||p.y!==position.y||
         Math.abs(p.x-position.x)+Math.abs(p.z-position.z)!==1||!sameFurnace(c,claim))
        throw new Error('The personal camp furnace is no longer safely adjacent.');
    };
    checkAdjacent();
    station={position};
  }else station=await ensureStation(c, { station: 'furnace', gather: args.gather !== false }, signal, runtime);
  if (c.inventory.count(input) < count || c.inventory.count(fuel) < fuelCount + (fuel === input ? count : 0)) throw new Error("The station was prepared and spent the necessary materials.");
  const key = `${c.options.host}:${c.options.port}:${c.state.dimension}:${station.position.x},${station.position.y},${station.position.z}`;
  // Wait for a local user of the same furnace instead of repeatedly failing/replanning.
  while(furnaceReservations.has(key)){live(c,signal);await new Promise((resolve,reject)=>{const timer=setTimeout(done,100);const abort=()=>{clearTimeout(timer);signal?.removeEventListener('abort',abort);reject(signal.reason);};function done(){signal?.removeEventListener('abort',abort);resolve();}signal?.addEventListener('abort',abort,{once:true});});}
  furnaceReservations.add(key); let window,ticket,produced=0;
  try {
    window = await openStation(c, 'furnace', station.position, signal, runtime,checkAdjacent); const m = menu(c, window);
    checkAdjacent?.();
    if (m.slots().slice(0, 3).some(Boolean)) {
      markBusy(c,station.position);
      throw new Error("Furnace is busy: existing items are not used.");
    }
    // A furnace with input can consume the first fuel item in the very
    // same tick, before a click acknowledgement reports the fuel count.
    // Stage all fuel in an empty furnace so both transfers remain observable.
    for (const [name, amount, slot] of [[fuel, fuelCount, 1], [input, count, 0]]) for (let n = 0; n < amount; n++) {
      const source = m.slots().findIndex((s, index) => index >= m.playerStart && index < m.playerStart + 36 && s?.name === name);
      if (source < 0) throw new Error(`The subject is gone ${name}.`);
      await moveOne(c, m, source, slot, signal);
    }
    if(args.trackBatch===true&&count<=3){
      ticket={position:{...station.position},dimension:c.state.dimension,connection:c.connectionAbort,
        key,item,input,fuel,fuelCount,until:Date.now()+90000};
      if(!sameFurnace(c,ticket))ticket=null;
    }
    const deadline = Date.now() + count * 11000 + 10000;
    while (produced < count) {
      live(c, signal);
      await c.waitFor(() => m.slots()[2]?.name === item, { event: 'container', signal, timeoutMs: Math.max(1, Math.min(15000, deadline - Date.now())) });
      const before = c.inventory.count(item); await withdraw(c, m, 2, signal); produced += c.inventory.count(item) - before;
      if (Date.now() >= deadline && produced < count) throw new Error("The swimming budget has expired.");
    }
    // Unburnt fuel remains owned by this bot. Burning fuel cannot be recovered.
    if (m.slots()[1]) await withdraw(c, m, 1, signal);
    return { ok: true, serverConfirmed: true, item: 'minecraft:' + item, produced, station: station.position };
  } catch (error) {
    if(signal?.aborted&&ticket&&produced<count&&sameFurnace(c,ticket))
      interruptedBatches.set(c,{...ticket,remaining:count-produced});
    throw error;
  } finally {
    try { await closeMenu(c, window, signal); } finally { furnaceReservations.delete(key); }
  }
}
