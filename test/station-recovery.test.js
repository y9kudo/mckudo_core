import test from 'node:test';
import assert from 'node:assert/strict';
import minecraftData from 'minecraft-data';
import {catalogFromMinecraftData,createSurvivalReactor} from '../overmindmc.js';
import {ensureStation} from '../packages/omconnect/src/crafting.js';
import {normalizeActionFailure} from '../packages/omconnect/src/failures.js';

const registry=minecraftData('1.21.1'),catalog=catalogFromMinecraftData(registry);
const inventory={'minecraft:diamond':3,'minecraft:stick':4,'minecraft:birch_planks':1};
const self={health:20,food:20,position:{x:5.5,y:23,z:-12.5}};
const table={name:'minecraft:crafting_table',position:{x:9,y:25,z:17}};
const birch={name:'minecraft:birch_log',position:{x:6,y:64,z:-12}};
const observe=(blocks,stock=inventory)=>({self,inventory:stock,dimension:'minecraft:overworld',world:{sampledBlocks:blocks}});

test('a failed approach to a sampled table redirects the diamond pickaxe plan to wood',async()=>{
  const reactor=createSurvivalReactor({catalog,targets:{'minecraft:diamond_pickaxe':1},clock:()=>0});
  const o=observe([table,birch]);
  const first=reactor.react(o).action;
  assert.equal(first.args.item,'minecraft:diamond_pickaxe');
  const c={registry,state:{...self,status:'ready'},world:{findBlocks:async()=>({blocks:[table]})},
    inventory:{count:()=>0,snapshot:()=>inventory}};
  const runtime={approach:async()=>{throw Error('No safe route.');}};
  let failure;
  await assert.rejects(ensureStation(c,{station:'crafting_table',gather:false},new AbortController().signal,runtime),error=>{
    failure=normalizeActionFailure(error);
    return failure.code==='INSUFFICIENT_RESOURCES' && failure.evidence.facts.missingStation===table.name;
  });
  reactor.recordResult({outcome:'failure',failure},first);
  const next=reactor.react(o).action;
  assert.equal(next?.skill,'dig');
  assert.equal(next?.args.block,birch.name);
  assert.equal(reactor.react(observe([table],{...inventory,'minecraft:birch_planks':4})).action?.args.item,table.name);
});
test('a newly seen table remains eligible while the unreachable one is on cooldown',()=>{
  let now=0;
  const reactor=createSurvivalReactor({catalog,targets:{'minecraft:diamond_pickaxe':1},clock:()=>now});
  const o=observe([table,birch]);
  const first=reactor.react(o).action;
  reactor.recordResult({outcome:'failure',failure:{code:'INSUFFICIENT_RESOURCES',evidence:{facts:{missingStation:table.name}}}},first);
  now=3000;
  assert.equal(reactor.react(o).action?.skill,'dig');
  const close={...table,position:{x:6,y:23,z:-12}};
  assert.equal(reactor.react(observe([table,birch,close])).action?.args.item,'minecraft:diamond_pickaxe');
  now=61000;
  assert.equal(reactor.react(o).action?.args.item,'minecraft:diamond_pickaxe');
});
