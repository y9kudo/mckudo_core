import test from 'node:test';
import assert from 'node:assert/strict';
import minecraftData from 'minecraft-data';
import {catalogFromMinecraftData,createSurvivalReactor,createActionEvidenceMemory} from '../overmindmc.js';

const registry=minecraftData('1.21.1'),catalog=catalogFromMinecraftData(registry);
function mine({wall='stone',hazard=false,exploration=true,protectedWall=false,unsupported=false}={}) {
  const blocks=new Map([['0,65,2',wall],['0,64,3','iron_ore']]);
  if (hazard) blocks.set('1,65,2','lava');
  const client={registry,world:{blockAt(p){
    const value=blocks.get([p.x,p.y,p.z].join(',')) ?? (p.y<64 && !(unsupported && p.z===2)?'stone':'air');
    return {...registry.blocksByName[value],position:p};
  }},protection:{check:({position:p})=>({allowed:!(protectedWall && p.x===0 && p.y===65 && p.z===2)})}};
  const reactor=createSurvivalReactor({client,catalog,exploration,actionEvidence:createActionEvidenceMemory({worldId:'ore',clock:()=>0}),clock:()=>0,targets:{'minecraft:raw_iron':1}});
  const observe=()=>reactor.react({dimension:'minecraft:overworld',inventory:{'minecraft:stone_pickaxe':1},
    self:{health:20,food:20,position:{x:.5,y:64,z:.5}},world:{sampledBlocks:[{name:'minecraft:iron_ore',position:{x:0,y:64,z:3}}]}}).action;
  return {observe,blocks,reactor};
}
test('a short obstructed ore approach opens the wall and checks the ore again',()=>{
  const {observe,blocks}=mine();
  const first=observe();
  assert.equal(first.skill,'dig');
  assert.equal(first.args.block,'minecraft:stone');
  assert.equal(first.args.z,2);
  blocks.delete('0,65,2');
  assert.equal(observe().args.block,'minecraft:iron_ore');
});
test('an ore directly touching water must not lure the miner into a repeated approach',()=>{
  const blocks=new Map([['0,64,3','iron_ore'],['0,65,3','water'],['5,64,0','iron_ore']]);
  const client={registry,world:{blockAt(p){
    const value=blocks.get([p.x,p.y,p.z].join(','))??(p.y<64||p.x>=2||p.z>=2?'stone':'air');
    return {...registry.blocksByName[value],position:p};
  }}};
  const reactor=createSurvivalReactor({client,catalog,targets:{'minecraft:raw_iron':1}});
  const sampledBlocks=[{x:0,y:64,z:3},{x:5,y:64,z:0}].map(position=>({name:'minecraft:iron_ore',position}));
  const result=reactor.react({dimension:'minecraft:overworld',inventory:{'minecraft:stone_pickaxe':1},
    self:{health:20,food:20,position:{x:.5,y:64,z:.5}},world:{sampledBlocks}});
  assert.ok(result.action?.args.x>0,result.reason);
  assert.equal(result.action.args.z,0);
});
test('a changed approach revives an ore target even with shared failure memory enabled',()=>{
  const {observe,blocks,reactor}=mine({wall:'air',exploration:false});
  const first=observe();
  assert.equal(first.args.block,'minecraft:iron_ore');
  reactor.recordResult({outcome:'failure',failure:{code:'NO_PATH'}},first);
  assert.equal(observe(),null);
  blocks.set('1,64,3','stone');
  assert.deepEqual(observe(),first);
});
function shaft(ores, open) {
  const blockAt = p => {
    const k = [p.x,p.y,p.z].join(',');
    const name = open.has(k) ? 'air' : ores.has(k) ? 'deepslate_diamond_ore' : 'deepslate';
    return {...registry.blocksByName[name],position:p};
  };
  const client={registry,world:{blockAt,minY:-64}};
  const reactor=createSurvivalReactor({client,catalog,targets:{'minecraft:diamond':1}});
  const sampledBlocks = [...ores].map(k=>{
    const [x,y,z] = k.split(',').map(Number);
    return {name:'minecraft:deepslate_diamond_ore',position:{x,y,z}};
  });
  return ()=>reactor.react({dimension:'minecraft:overworld',inventory:{'minecraft:iron_pickaxe':1},
    self:{health:20,food:20,position:{x:.5,y:-5,z:.5}},world:{sampledBlocks}}).action;
}
test('a local seam above the miner starts a staircase up instead of a level tunnel below it',()=>{
  const open=new Set(['0,-5,0','0,-4,0']);
  const a=shaft(new Set(['7,4,0']),open)();
  assert.equal(a.skill,'dig');
  assert.deepEqual([a.args.x,a.args.y,a.args.z],[0,-3,0]);
});
test('a remote exposed face cannot steal a local descent when a second vein is buried',()=>{
  const ores=new Set(['3,-15,-6','16,-5,0']);
  const open=new Set(['0,-5,0','0,-4,0','3,-14,-6']);
  const observe=shaft(ores,open);
  const a=observe();
  assert.equal(a.args.block,'minecraft:deepslate');
  assert.equal(a.args.y,-4);
  open.add([a.args.x,a.args.y,a.args.z].join(','));
  const b=observe();
  assert.deepEqual([b.args.x,b.args.y,b.args.z],[a.args.x,-5,a.args.z]);
});
test('a known buried vein stops the descent at its observed elevation',()=>{
  const open=new Set(['0,-5,0','0,-4,0','1,-5,0','1,-4,0']);
  const a=shaft(new Set(['7,-5,0']),open)();
  assert.equal(a.skill,'navigate');
  assert.deepEqual([a.args.x,a.args.y,a.args.z],[1,-5,0]);
});
test('an exposed face below a ledge is approached by a supported step even inside five blocks',()=>{
  // The camera is 4.69 blocks from this face. A pocket of air behind the
  // floor must not trigger a long walk to a disconnected lower gallery.
  const open=new Set(['0,-5,0','0,-4,0','2,-7,1','2,-6,1']);
  const observe=shaft(new Set(['2,-8,1']),open);
  for(const y of [-4,-5,-6]){
    const action=observe();
    assert.equal(action.skill,'dig');
    assert.equal(action.args.block,'minecraft:deepslate');
    assert.deepEqual([action.args.x,action.args.y,action.args.z],[1,y,0]);
    open.add([1,y,0].join(','));
  }
  const step=observe();
  assert.equal(step.skill,'navigate');
  assert.deepEqual([step.args.x,step.args.y,step.args.z],[1,-6,0]);
});
test('an exposed vein in a disconnected gallery gets a supported approach before a dig request',()=>{
  const open=new Set(['0,-5,0','0,-4,0','11,-8,0','11,-7,0']);
  const observe=shaft(new Set(['12,-8,0']),open);
  const head=observe();
  assert.equal(head.skill,'dig');
  assert.equal(head.args.block,'minecraft:deepslate');
  assert.deepEqual([head.args.x,head.args.y,head.args.z],[1,-4,0]);
  open.add('1,-4,0');
  const foot=observe();
  assert.deepEqual([foot.args.x,foot.args.y,foot.args.z],[1,-5,0]);
});
test('a planned deep trip packs visible wood for a portable table and sticks, then leaves',()=>{
  const oak={x:1,y:64,z:1};
  const client={registry,world:{blockAt:p=>({...registry.blocksByName[p.x===1&&p.y===64&&p.z===1?'oak_log':p.y<64?'stone':'air'],position:p})}};
  const reactor=createSurvivalReactor({client,catalog,targets:{'minecraft:diamond_pickaxe':1}});
  const observe=stock=>reactor.react({dimension:'minecraft:overworld',inventory:{'minecraft:iron_pickaxe':1,...stock},
    self:{health:20,food:20,position:{x:.5,y:64,z:.5}},world:{sampledBlocks:[{name:'minecraft:oak_log',position:oak}]}}).action;
  assert.equal(observe({'minecraft:birch_planks':3}).args.block,'minecraft:oak_log');
  assert.equal(observe({'minecraft:oak_log':2}).args.block,'minecraft:stone');
  assert.equal(observe({'minecraft:crafting_table':1,'minecraft:stick':2}).args.block,'minecraft:stone');
});
test('the approach leaves hazardous, protected, unsupported and non-terrain cells alone',()=>{
  for (const settings of [{hazard:true},{protectedWall:true},{unsupported:true},{wall:'crafting_table'},{exploration:false}]) {
    const action=mine(settings).observe();
    assert.notEqual(action?.args?.z,2);
  }
});
