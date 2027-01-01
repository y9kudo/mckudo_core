import test from 'node:test';
import assert from 'node:assert/strict';
import {OMConnect} from '../omconnect/index.js';
import {createOMAdapter} from '../adapters/omconnect.js';
import {catalogFromMinecraftData,createSurvivalReactor} from '../overmindmc.js';
test('nearby stone cannot crowd birch and deep iron out of perception or resource planning',async()=>{
  const c=new OMConnect();Object.assign(c.state,{position:{x:.5,y:1,z:.5},health:20,food:20,dimension:'minecraft:overworld',status:'ready'});
  const birch={name:'minecraft:birch_log',position:{x:8,y:1,z:0},distance:8,properties:{}},iron={name:'minecraft:deepslate_iron_ore',position:{x:8,y:-20,z:2},distance:23,properties:{}};
  const common=Array.from({length:256},(_,i)=>({name:'minecraft:stone',position:{x:i%16,y:0,z:Math.floor(i/16)},distance:1,properties:{}}));
  c.world.findBlocks=async({names})=>({blocks:names.includes('minecraft:stone')?structuredClone(common):names.includes('minecraft:birch_log')?[birch]:names.includes('minecraft:deepslate_iron_ore')?[iron]:[],revision:0,truncated:false});
  c.world.blockAt=p=>c.world.Block.fromStateId(c.registry.blocksByName[Math.floor(p.x)===8&&Math.floor(p.y)===1&&Math.floor(p.z)===0?'birch_log':p.y<1?'stone':'air'].defaultState,0);
  const catalog=catalogFromMinecraftData(c.registry),adapter=createOMAdapter(c,{catalog,trackedBlocks:['stone','#logs','#ores']}),o=await adapter.observe({signal:c.connectionAbort.signal});
  assert.ok(o.world.sampledBlocks.some(b=>b.name==='minecraft:birch_log'));assert.ok(o.world.sampledBlocks.some(b=>b.name==='minecraft:deepslate_iron_ore'));
  const reactor=createSurvivalReactor({client:c,catalog,targets:{stone_pickaxe:1},exploration:false});reactor.react(o);
  assert.ok(reactor.snapshot().plan.some(p=>p.item==='minecraft:birch_log'));
  assert.equal(reactor.snapshot().plan.some(p=>p.item==='minecraft:oak_log'),false);await c.close();
});
test('a dense copper seam cannot hide the rare ores needed for a portal trip',async()=>{
  const c=new OMConnect();
  try{
    Object.assign(c.state,{position:{x:.5,y:4,z:.5},health:20,food:20,dimension:'minecraft:overworld',status:'ready'});
    const common=Array.from({length:48},(_,i)=>({name:'minecraft:copper_ore',position:{x:i%8,y:0,z:Math.floor(i/8)},distance:8,properties:{}}));
    const required=['iron_ore','deepslate_gold_ore','deepslate_diamond_ore'].map((n,i)=>({
      name:'minecraft:'+n,position:{x:11+i,y:-9-i,z:2},distance:21,properties:{}}));
    const calls=[];
    c.world.findBlocks=async({names,count,radius})=>{
      if(names.includes('minecraft:stone'))return {blocks:[],revision:c.world.revision,truncated:true};
      calls.push({names,count,radius});
      const blocks=[...common,...required].filter(b=>names.includes(b.name));
      return {blocks:blocks.slice(0,count),revision:c.world.revision,truncated:blocks.length>count};
    };
    const adapter=createOMAdapter(c,{trackedBlocks:['stone','#ores'],searchRadius:32});
    const o=await adapter.observe({signal:c.connectionAbort.signal});
    for(const b of required)assert.ok(o.world.sampledBlocks.some(q=>q.name===b.name),b.name);
    assert.ok(calls.length<=4&&calls.every(q=>q.radius<=32));
    const n=calls.length;
    await adapter.observe({signal:c.connectionAbort.signal});
    assert.equal(calls.length,n,'reuse the current observation');
  }finally{await c.close();}
});

test('a nearby obsidian sheet cannot exhaust the samples for other observed deposits',async()=>{
  const c=new OMConnect();
  try{
    Object.assign(c.state,{position:{x:.5,y:4,z:.5},health:20,food:20,dimension:'minecraft:overworld',status:'ready'});
    const sheet=Array.from({length:64},(_,i)=>({name:'minecraft:obsidian',position:{x:i%8,y:0,z:Math.floor(i/8)},distance:10,properties:{}}));
    const remote={name:'minecraft:obsidian',position:{x:64,y:53,z:2},distance:81,properties:{}};
    c.world.findBlocks=async({names,count})=>({blocks:names.includes('minecraft:stone')?[]:[...sheet,remote].slice(0,count),
      revision:c.world.revision,truncated:false});
    const adapter=createOMAdapter(c,{trackedBlocks:['stone','obsidian']});
    const o=await adapter.observe({signal:c.connectionAbort.signal});
    assert.ok(o.world.sampledBlocks.some(b=>b.position.y===53));
  }finally{await c.close();}
});

test('obsidian sampling retains another region when a flooded sheet fills the entire budget',async()=>{
  const c=new OMConnect();
  try{
    Object.assign(c.state,{position:{x:.5,y:63,z:.5},health:20,food:20,dimension:'minecraft:overworld',status:'ready'});
    const sheet=Array.from({length:235},(_,i)=>({name:'minecraft:obsidian',
      position:{x:i%16,y:-55,z:Math.floor(i/16)},distance:119,properties:{}}));
    const frame=Array.from({length:10},(_,i)=>({name:'minecraft:obsidian',
      position:{x:144+i%4,y:63+Math.floor(i/4),z:2},distance:146,properties:{}}));
    const candidates=[...sheet,...frame];
    c.world.findBlocks=async({names,count})=>({blocks:names.includes('minecraft:stone')?[]:candidates.slice(0,count),
      revision:c.world.revision,truncated:false});
    const adapter=createOMAdapter(c,{trackedBlocks:['stone','obsidian']});
    const {world}=await adapter.observe({signal:c.connectionAbort.signal});
    assert.equal(world.sampledBlocks.filter(b=>b.position.y>0).length,10);
    assert.equal(world.sampledBlocks.length,128);
    assert.deepEqual(world.sampledBlocks[0].position,sheet[0].position);
    assert.equal(world.scanTruncated,true);
  }finally{await c.close();}
});

test('basic stone preparation opens local soil instead of chasing an unreachable distant face',()=>{
  const c=new OMConnect();Object.assign(c.state,{position:{x:.5,y:1,z:.5},health:20,food:20,dimension:'minecraft:overworld',status:'ready'});
  c.world.blockAt=p=>c.world.Block.fromStateId(c.registry.blocksByName[p.x===20&&p.y===0?'stone':p.y<0?'stone':p.y<1?'dirt':'air'].defaultState,0);
  const catalog=catalogFromMinecraftData(c.registry),reactor=createSurvivalReactor({client:c,catalog,targets:{cobblestone:1}});
  const result=reactor.react({dimension:'minecraft:overworld',self:c.state,inventory:{'minecraft:wooden_pickaxe':1},world:{sampledBlocks:[{name:'minecraft:stone',position:{x:20,y:0,z:0}}]}});
  assert.equal(result.action.skill,'dig');assert.equal(result.action.args.block,'minecraft:dirt');assert.ok(Math.hypot(result.action.args.x,result.action.args.z)<2);
});
