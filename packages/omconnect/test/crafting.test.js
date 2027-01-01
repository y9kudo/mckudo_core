import test from 'node:test';
import assert from 'node:assert/strict';
import { OMConnect } from '../src/client.js';
import {prepareBed} from '../src/rest.js';
import { craftingRecipes, chooseCraftingRecipe, craft, ensureStation, smelt, smeltingRecipe, smith } from '../src/crafting.js';

const registry = new OMConnect().registry;
const empty = () => ({ itemCount: 0 });
const raw = (name, count = 1) => ({ itemCount: count, itemId: registry.itemsByName[name].id, components: [], removeComponents: [] });
const nameOf = value => value?.itemCount ? registry.items[value.itemId].name : null;
const signal = () => new AbortController().signal;

function fixture(initial = {}, { station, ack = true, resultOnly = false, rejectResult = false, firstSmelt } = {}) {
  const c = new OMConnect(), packets = [], invoked = [], blocks = new Map(); c.recipeBook=null;
  c.state = { ...c.state, status: 'ready', health: 20, food: 20, position: { x: .5, y: 1, z: .5 }, onGround: true };
  c.lookAt = () => {}; c.waitForLook = async () => {};
  let inventory = Array.from({ length: 46 }, empty), active = null, cursor = empty(), revision = 0, burnTimer;
  let furnaceSlots=null;
  const add = (list, name, count, start = 9, end = 45) => {
    let target = list.findIndex((v, i) => i >= start && i < end && nameOf(v) === name && v.itemCount + count <= 64);
    if (target < 0) target = list.findIndex((v, i) => i >= start && i < end && !v.itemCount);
    assert.notEqual(target, -1); list[target] = raw(name, (list[target].itemCount || 0) + count);
  };
  for (const [name, count] of Object.entries(initial)) add(inventory, name, count);
  const posKey = p => `${Math.floor(p.x)},${Math.floor(p.y)},${Math.floor(p.z)}`;
  if (station) blocks.set('2,1,0', station);
  c.world.blockAt = p => { const name = blocks.get(posKey(p)) || (p.y < 1 ? 'stone' : 'air'); return { name, boundingBox: name === 'air' ? 'empty' : 'block', shapes: name === 'air' ? [] : [[0, 0, 0, 1, 1, 1]] }; };
  c.world.findBlocks = async ({ names }) => ({ blocks: [...blocks].filter(([, n]) => names.includes(n)).map(([key, name]) => { const [x,y,z] = key.split(',').map(Number); return { name: 'minecraft:' + name, position: {x,y,z} }; }) });
  const sync = () => {
    revision++;
    if (active) {
      c.containers.updateWindow({ windowId: 1, stateId: revision, items: structuredClone(active.slots), carriedItem: structuredClone(cursor) });
      inventory.splice(9, 36, ...structuredClone(active.slots.slice(active.top)));
    } else c.inventory.updateWindow({ windowId: 0, stateId: revision, items: structuredClone(inventory), carriedItem: structuredClone(cursor) });
    c.emit('inventory'); c.emit('container');
  };
  const recompute = () => {
    const slots = active?.slots || inventory;
    if(active?.station==='smithing_table'){
      slots[3]=nameOf(slots[0])==='netherite_upgrade_smithing_template'&&nameOf(slots[1])==='diamond_pickaxe'&&nameOf(slots[2])==='netherite_ingot'?raw('netherite_pickaxe'):empty();return;
    }
    if (active?.station === 'furnace') {
      if (!burnTimer && nameOf(slots[0]) === 'raw_iron' && nameOf(slots[1]) === 'coal') burnTimer = setTimeout(() => {
        const amount = firstSmelt??slots[0].itemCount,remaining=slots[0].itemCount-amount;
        slots[0] = remaining>0?raw('raw_iron',remaining):empty(); slots[1].itemCount--; slots[2] = raw('iron_ingot', amount); sync();
      }, 30);
      return;
    }
    const width = active ? 3 : 2, grid = slots.slice(1, active ? 10 : 5).map(nameOf), isPlank = n => n?.endsWith('_planks');
    slots[0] = empty();
    if (rejectResult) return;
    if (grid[0] === 'birch_log' && grid.slice(1).every(n => !n)) slots[0] = raw('birch_planks', 4);
    if (width === 2 && grid.every(isPlank)) slots[0] = raw('crafting_table');
    if (width === 3 && grid.slice(0,3).every(n=>n==='white_wool')&&grid.slice(3,6).every(isPlank)&&
      !grid.slice(6).some(Boolean))slots[0]=raw('white_bed');
    if (width === 2 && isPlank(grid[0]) && isPlank(grid[2]) && !grid[1] && !grid[3]) slots[0] = raw('stick', 4);
    if (width === 3 && grid.slice(0, 3).every(isPlank) && grid[4] === 'stick' && grid[7] === 'stick' && [3,5,6,8].every(i => !grid[i])) slots[0] = raw('wooden_pickaxe');
    if (width === 3 && !grid[4] && grid.filter(Boolean).length === 8 && grid.filter(Boolean).every(n => n === 'cobblestone')) slots[0] = raw('furnace');
  };
  c.client = { state: 'play', end() {}, write(name, p) {
    packets.push({ name, p: structuredClone(p) });
    if (name === 'block_place') {
      const station = blocks.get(posKey(p.location)), top = station === 'crafting_table' ? 10 : station==='smithing_table'?4:3;
      assert.ok(station); active = { station, top, slots: [...Array.from({length:top}, empty), ...structuredClone(inventory.slice(9,45))] };
      if(station==='furnace'&&furnaceSlots)active.slots.splice(0,3,...structuredClone(furnaceSlots));
      c.containers.open({ windowId:1, inventoryType: station === 'crafting_table' ? 12 : station==='smithing_table'?21:14 }); sync();
    }
    if (name === 'close_window') {
      if (active) { inventory.splice(9,36,...structuredClone(active.slots.slice(active.top))); if(active.station === 'crafting_table') for(const s of active.slots.slice(1,10)) if(s.itemCount)add(inventory,nameOf(s),s.itemCount); }
      else for(let i=1;i<=4;i++) { if(inventory[i].itemCount)add(inventory,nameOf(inventory[i]),inventory[i].itemCount); inventory[i]=empty(); }
      if(cursor.itemCount)add(inventory,nameOf(cursor),cursor.itemCount);
      cursor=empty(); active=null;
    }
    if (name === 'window_click' && ack) {
      assert.equal(p.stateId,-1); const slots = active?.slots || inventory, top = active?.top || 9;
      if (p.slot < 0) { sync(); return; }
      const source = slots[p.slot];
      if (p.mode === 1) {
        if(active?.station==='smithing_table'&&p.slot===3&&!resultOnly)for(let i=0;i<3;i++)slots[i]=empty();
        if (!resultOnly) { slots[p.slot]=empty(); if(p.slot===0 && active?.station!=='furnace')for(let i=1;i<(active?10:5);i++)slots[i]=empty(); }
        add(slots,nameOf(source),source.itemCount,top,top+36);
      } else if (!cursor.itemCount) { cursor=structuredClone(source); slots[p.slot]=empty(); }
      else if(p.mouseButton===1) { slots[p.slot]=raw(nameOf(cursor),(source.itemCount||0)+1); cursor.itemCount--; }
      else { slots[p.slot]=structuredClone(cursor); cursor=empty(); }
      recompute(); sync();
    }
  }};
  const runtime = {
    approach: async () => {},
    run: async (_c, action) => {
      invoked.push(action);
      if(action.skill==='gather') { add(inventory, action.args.block==='#logs'?'birch_log':'cobblestone',1); sync(); return {ok:true}; }
      if(action.skill==='place') {
        const i=inventory.findIndex(s=>nameOf(s)===action.args.block); assert.notEqual(i,-1); inventory[i].itemCount--; blocks.set(posKey(action.args),action.args.block); sync(); return {ok:true};
      }
      throw new Error(`Unexpected ${action.skill}`);
    }
  };
  sync(); return { c, runtime, packets, invoked, dispose:()=>clearTimeout(burnTimer),
    restoreFurnace:slots=>{clearTimeout(burnTimer);furnaceSlots=slots;} };
}

test('registry recipes resolve mixed vanilla planks while preserving species recipes and batch outputs', () => {
  const mixed=chooseCraftingRecipe(registry,'crafting_table',{'minecraft:oak_planks':2,'minecraft:birch_planks':2});
  assert.equal(mixed.cells.length,4); assert.equal(mixed.cells.filter(c=>c.item==='birch_planks').length,2);
  assert.equal(chooseCraftingRecipe(registry,'oak_slab',{birch_planks:3}),null);
  assert.equal(chooseCraftingRecipe(registry,'stick',{oak_planks:1}),null);
  assert.equal(chooseCraftingRecipe(registry,'stick',{oak_planks:2}).count,4);
  assert.equal(craftingRecipes(registry,'diamond_chestplate')[0].table,true);
  assert.deepEqual(craftingRecipes(registry,'cake'),[]);
});

test('smithing consumes the template and ingot only after authoritative result and closes menu',async()=>{
  const {c,runtime}=fixture({diamond_pickaxe:1,netherite_ingot:1,netherite_upgrade_smithing_template:1},{station:'smithing_table'});
  const result=await smith(c,{item:'diamond_pickaxe'},signal(),runtime);
  assert.equal(result.serverConfirmed,true);assert.equal(c.inventory.count('netherite_pickaxe'),1);assert.equal(c.inventory.count('diamond_pickaxe'),0);assert.equal(c.inventory.count('netherite_ingot'),0);assert.equal(c.inventory.count('netherite_upgrade_smithing_template'),0);assert.equal(c.containers.current,null);
});
test('smithing refuses missing template before opening a workstation',async()=>{
  const {c,runtime,packets}=fixture({diamond_pickaxe:1,netherite_ingot:1},{station:'smithing_table'});
  await assert.rejects(smith(c,{item:'diamond_pickaxe'},signal(),runtime),/upgrade template/i);assert.equal(packets.length,0);
});

test('inventory crafting only reports server-confirmed inputs, cursor and new result items', async () => {
  const {c,runtime,packets}=fixture({birch_log:2});
  const result=await craft(c,{item:'birch_planks',count:5},signal(),runtime);
  assert.equal(result.produced,8);assert.equal(result.times,2);assert.equal(c.inventory.count('birch_log'),0);assert.equal(c.inventory.count('birch_planks'),8);
  assert.equal(c.inventory.cursor,null);assert.equal(c.inventory.slots.slice(0,5).some(Boolean),false);
  assert.ok(packets.every(p=>p.name!=='window_click'||p.p.changedSlots.length===0));
});

test('3x3 crafting opens the workbench and closes and resyncs after collecting the result', async () => {
  const {c,runtime,packets}=fixture({birch_planks:3,stick:2},{station:'crafting_table'});
  const result=await craft(c,{item:'wooden_pickaxe',count:1},signal(),runtime);
  assert.equal(result.produced,1);assert.equal(c.inventory.count('wooden_pickaxe'),1);assert.equal(c.containers.current,null);
  assert.equal(c.inventory.cursor,null);assert.equal(c.containerRequest,false);
  assert.ok(packets.some(p=>p.name==='block_place'));assert.ok(packets.some(p=>p.name==='close_window'&&p.p.windowId===1));
});

test('unacknowledged clicks cannot invent a crafted item and cancellation closes the inventory', async () => {
  const {c,runtime,packets}=fixture({birch_log:1},{ack:false});
  await assert.rejects(craft(c,{item:'birch_planks'},AbortSignal.timeout(30),runtime));
  assert.equal(c.inventory.count('birch_planks'),0);assert.equal(c.inventory.count('birch_log'),1);
  assert.equal(packets.filter(p=>p.name==='window_click').length,1);
});

test('output growth alone cannot acknowledge a result click while recipe inputs remain', async () => {
  const {c,runtime}=fixture({birch_log:1},{resultOnly:true});
  await assert.rejects(craft(c,{item:'birch_planks'},AbortSignal.timeout(40),runtime));
  assert.equal(c.inventory.count('birch_planks'),4);
});

test('prefer a carried furnace on a trek and keep a distant station as a fallback',async()=>{
  for(const [distance,placement,created] of [[3,true,false],[54,true,true],[54,false,false]]){
    const {c,runtime}=fixture({furnace:1});
    const walks=[];
    c.world.findBlocks=async()=>({blocks:[{name:'minecraft:furnace',position:{x:distance,y:1,z:0}}]});
    runtime.approach=async(_,p)=>walks.push(p.x);
    if(!placement)c.world.blockAt=()=>null;
    const result=await ensureStation(c,{station:'furnace',gather:false},signal(),runtime);
    assert.equal(result.created,created);
    assert.deepEqual(walks,created?[]:[distance]);
  }
});

test('station provisioning from an empty inventory follows logs, planks, table, pickaxe and furnace', async () => {
  const {c,runtime,invoked}=fixture();
  const table=await ensureStation(c,{station:'crafting_table'},signal(),runtime);
  assert.equal(table.created,true);assert.ok(invoked.some(a=>a.args.block==='#logs'));
  const furnace=await ensureStation(c,{station:'furnace'},signal(),runtime);
  assert.equal(furnace.created,true);assert.equal(c.inventory.count('wooden_pickaxe'),1);
  assert.equal(invoked.filter(a=>a.skill==='gather'&&a.args.item==='cobblestone').length,8);
});

test('a local bed attempt cannot send the traveller back across a bridge for wood or a table',async()=>{
  const {c,runtime}=fixture({white_wool:3,oak_planks:2});
  c.state.dimension='minecraft:overworld';
  const radii=[];
  c.world.findBlocks=async opts=>{
    if(opts.classes)return {blocks:[]};
    radii.push(opts.radius);
    return {blocks:opts.radius>=40?[{name:'minecraft:crafting_table',position:{x:40,y:1,z:0}}]:[]};
  };
  runtime.approach=async()=>assert.fail('attempted to leave the campsite');
  runtime.run=async(client,action)=>{
    assert.equal(action.skill,'gather');
    assert.equal(action.args.localOnly,true);
    throw Error('No local timber');
  };
  await assert.rejects(prepareBed(c,{localOnly:true},signal(),runtime),/No local timber/);
  assert.deepEqual(radii,[8]);
  assert.equal(c.inventory.count('white_wool'),3);
});

test('a local gathering request restricts the real search while ordinary requests retain their radius',async()=>{
  const {c}=fixture(),seen=[];
  c.world.resolveSelectors=()=>['minecraft:birch_log'];
  c.world.findBlocks=async({radius})=>{seen.push(radius);return {blocks:[]};};
  for(const localOnly of [true,false]){
    await assert.rejects(c.execute({skill:'gather',args:{block:'#logs',count:1,localOnly}}),/No achievable block/);
  }
  assert.deepEqual(seen,[8,64]);
});

test('bed preparation reserves the recipe planks after constructing its own workbench',async()=>{
  for(const station of [undefined,'crafting_table']){
    const {c,runtime,invoked}=fixture({white_wool:3,birch_planks:4},{station});
    c.state.dimension='minecraft:overworld';
    const find=c.world.findBlocks,send=c.client.write,run=runtime.run;
    c.world.findBlocks=opts=>opts.classes?Promise.resolve({blocks:[]}):find(opts);
    runtime.run=async(client,a,signal)=>{
      if(a.skill!=='select')return run(client,a,signal);
      assert.equal(a.args.item,'white_bed');
      assert.equal(c.inventory.count('white_bed'),1);
    };
    c.client.write=(name,p)=>{
      if(name!=='block_place'||p.location.y!==0)return send(name,p);
      const read=c.world.blockAt;
      c.world.blockAt=q=>q.y===1?{name:'white_bed'}:read(q);
    };
    const result=await prepareBed(c,{localOnly:true},signal(),runtime);
    assert.equal(result.serverConfirmed,true);
    assert.equal(invoked.filter(a=>a.args.block==='#logs').length,station?0:1);
    assert.equal(c.inventory.count('birch_planks'),1);
  }
});

test('furnace consumes confirmed raw input and fuel and withdraws authoritative output', async () => {
  const {c,runtime,packets,dispose}=fixture({raw_iron:3,coal:1},{station:'furnace'});
  try {
    const result=await smelt(c,{item:'iron_ingot',count:3},signal(),runtime);
    assert.equal(result.produced,3);assert.equal(c.inventory.count('iron_ingot'),3);assert.equal(c.inventory.count('raw_iron'),0);
    const transfers=packets.filter(p=>p.name==='window_click'&&p.p.mouseButton===1&&p.p.mode===0);
    assert.deepEqual(transfers.map(p=>p.p.slot),[1,0,0,0]);
    assert.equal(c.containers.current,null);assert.equal(c.inventory.cursor,null);
  } finally {dispose();}
});

test('a camp batch uses only the confirmed adjacent owned furnace, never walks or looks for a substitute',async()=>{
  const {c,runtime,packets,dispose}=fixture({raw_iron:2,coal:1},{station:'furnace'});
  const position={x:2,y:1,z:0},dimension=c.state.dimension='minecraft:overworld';
  c.world.findBlocks=async()=>assert.fail('no remote station search');
  runtime.approach=async()=>assert.fail('no travel from a sealed shelter');
  const batch=()=>smelt(c,{item:'iron_ingot',count:2,campFurnace:position,trackBatch:true},signal(),runtime);
  try{
    await assert.rejects(batch(),/camp furnace/i);
    c.protection.remember(dimension,position,c.world.blockAt(position));
    await assert.rejects(batch(),/camp furnace/i);
    c.state.position.x=1.5;
    c.entities.set(44,{kind:'player',position:{x:8,y:1,z:0}});
    await assert.rejects(batch(),/camp furnace/i);
    c.entities.clear();
    assert.equal(packets.some(p=>p.name==='block_place'),false);
    const result=await batch();
    assert.equal(result.produced,2);
    assert.deepEqual(result.station,position);
    assert.equal(c.inventory.count('iron_ingot'),2);
    assert.equal(c.containers.current,null);
  }finally{dispose();}
});

async function interruptBatch({owned=true,trackBatch=true,firstSmelt}={}){
  const f=fixture({raw_iron:2,coal:1},{station:'furnace',firstSmelt}),{c,runtime}=f;
  const position={x:2,y:1,z:0},dimension='minecraft:overworld';
  c.state.dimension=dimension;
  if(owned)c.protection.remember(dimension,position,c.world.blockAt(position));
  const interrupt=new AbortController(),wait=c.waitFor.bind(c);
  c.waitFor=(check,options)=>{
    if(options.event==='container'&&options.timeoutMs>10000&&c.inventory.count('iron_ingot')===(firstSmelt??0))
      interrupt.abort(new Error('urgent defence'));
    return wait(check,options);
  };
  try{
    await assert.rejects(smelt(c,{item:'iron_ingot',count:2,trackBatch},interrupt.signal,runtime),/urgent defence/);
    assert.equal(c.containers.current,null);
    assert.equal(c.inventory.count('raw_iron'),0);
    assert.equal(c.inventory.count('iron_ingot'),firstSmelt??0);
  }finally{f.dispose();c.waitFor=wait;}
  f.restoreFurnace([empty(),empty(),raw('iron_ingot',2-(firstSmelt??0))]);
  return {...f,position,dimension};
}
test('resume an interrupted tracked furnace batch from the same placement exactly once',async()=>{
  const {c,runtime,packets,dispose}=await interruptBatch();
  try{
    const resume=()=>smelt(c,{item:'iron_ingot',resume:true},signal(),runtime);
    const start=packets.length;
    const result=await resume();
    assert.equal(result.produced,2);
    assert.equal(result.serverConfirmed,true);
    assert.equal(c.inventory.count('iron_ingot'),2);
    assert.equal(c.containers.current,null);
    assert.deepEqual(packets.slice(start).filter(p=>p.name==='window_click'&&p.p.slot>=0).map(p=>p.p.slot),[2]);
    await assert.rejects(resume(),/no verified/i);
  }finally{dispose();}
});
test('only the remaining ingot of a partially withdrawn batch can be reclaimed',async()=>{
  const {c,runtime,dispose}=await interruptBatch({firstSmelt:1});
  try{
    const result=await smelt(c,{item:'iron_ingot',resume:true},signal(),runtime);
    assert.equal(result.produced,1);
    assert.equal(c.inventory.count('iron_ingot'),2);
  }finally{dispose();}
});

test('unowned, replaced, protected and mismatched furnaces never authorize interrupted output collection',async()=>{
  for(const issue of ['unowned','untracked','replacement','new region','player','extra','foreign','custom','wrong dimension','expired distance']){
    const {c,position,dimension,runtime,packets,restoreFurnace,dispose}=await interruptBatch({owned:issue!=='unowned',trackBatch:issue!=='untracked'});
    try{
      if(issue==='replacement')c.protection.forget(dimension,position);
      if(issue==='new region')c.protection.check=()=>({allowed:false});
      if(issue==='player')c.entities.set(88,{name:'player',kind:'player',position});
      if(issue==='extra')restoreFurnace([empty(),empty(),raw('iron_ingot',3)]);
      if(issue==='foreign')restoreFurnace([empty(),empty(),raw('gold_ingot',2)]);
      if(issue==='custom')restoreFurnace([empty(),empty(),{...raw('iron_ingot',2),components:[{type:'custom_name',data:'other'}]}]);
      if(issue==='wrong dimension')c.state.dimension='minecraft:the_nether';
      if(issue==='expired distance')c.state.position.x=101;
      const start=packets.length;
      await assert.rejects(smelt(c,{item:'iron_ingot',resume:true},signal(),runtime),/no verified|changed/i,issue);
      assert.equal(packets.slice(start).some(p=>p.name==='window_click'&&p.p.slot>=0),false,issue);
      assert.equal(c.containers.current,null);
    }finally{dispose();}
  }
});

test('smelting refuses unverified custom inputs and insufficient fuel before sending packets', async () => {
  const {c,runtime,packets}=fixture({raw_iron:3,stick:1},{station:'furnace'});
  await assert.rejects(smelt(c,{item:'iron_ingot',count:3},signal(),runtime),/Fuel/);
  await assert.rejects(smelt(c,{item:'iron_ingot',count:1,input:'diamond'},signal(),runtime),/ingredients for smelting/i);
  assert.equal(packets.length,0);assert.equal(smeltingRecipe(registry,'diamond'),null);
});
