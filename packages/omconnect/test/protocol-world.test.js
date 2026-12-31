import test from 'node:test';
import assert from 'node:assert/strict';
import minecraftData from 'minecraft-data';
import { recipeProtocol } from '../src/protocol-compat.js';
import { OMWorld } from '../src/world.js';

test('protocol 767 potion equipment ends after its effects and leaves the next slot intact',()=>{
  const registry=minecraftData('1.21.1'),before=JSON.stringify(registry.protocol);
  const {parser,serializer,outbound}=recipeProtocol(registry);
  for(const [hex,count] of [['5b010001e60701001f01060000',1],['5b018001e60701001f010600000100',2]]){
    const wire=Buffer.from(hex,'hex');
    const {data,metadata}=parser.parsePacketBuffer(wire);
    assert.equal(metadata.size,wire.length);
    assert.equal(data.name,'entity_equipment');
    assert.equal(data.params.equipments.length,count);
    const {item}=data.params.equipments[0];
    assert.equal(registry.items[item.itemId].name,'potion');
    assert.equal(item.components[0].data.potionId,6);
    assert.deepEqual(item.components[0].data.customEffects,[]);
    assert.deepEqual(serializer.createPacketBuffer(data),Buffer.from(hex,'hex'));
    assert.equal(outbound.createPacketBuffer({name:'set_creative_slot',params:{slot:36,item}}).toString('hex'),
      '32002401e60701001f01060000');
  }
  assert.equal(JSON.stringify(registry.protocol),before);
  assert.throws(()=>parser.parsePacketBuffer(Buffer.from('5b010001e60701001f010600','hex')));
});

test('world resource queries reuse authoritative section states and invalidate the edited chunk',async()=>{
  const registry=minecraftData('1.21.1'),world=new OMWorld(registry),position={x:.5,y:64,z:.5};
  const column=new world.Chunk({minY:-64,worldHeight:384});world.columns.set('0,0',column);column.setBlockStateId({x:3,y:64,z:0},registry.blocksByName.birch_log.defaultState);
  const options={classes:['#logs'],position,radius:32};const first=await world.findBlocks(options),second=await world.findBlocks(options);
  assert.equal(first.blocks[0].name,'minecraft:birch_log');assert.ok(first.stateReads>0);assert.equal(second.stateReads,0);assert.deepEqual(second.blocks,first.blocks);
  world.update({x:3,y:64,z:0},registry.blocksByName.air.defaultState);assert.equal((await world.findBlocks(options)).blocks.length,0);assert.equal(world.sectionIndex.snapshot().maxSections,256);
  world.reset('minecraft:the_end');assert.equal(world.sectionIndex.snapshot().sections,0);
});

test('legacy world bounds stay at zero and modern Overworld bounds extend below zero',()=>{
  const legacy=new OMWorld(minecraftData('1.16.5')),modern=new OMWorld(minecraftData('1.21.1'));
  assert.equal(legacy.minY,0);assert.equal(legacy.height,256);assert.equal(modern.minY,-64);assert.equal(modern.height,384);
});

test('1.21.1 recipe ID 15 decodes as smelting without modifying shared registry', () => {
  const registry = minecraftData('1.21.1'), before = JSON.stringify(registry.protocol);
  const {parser,serializer} = recipeProtocol(registry);
  const packet = {name:'declare_recipes',params:{recipes:[{name:'minecraft:iron_ingot',type:'minecraft:smelting',data:{group:'',category:0,ingredient:[],result:{itemCount:0},experience:.7,cookTime:200}}]}};
  const buffer = serializer.createPacketBuffer(packet);
  // packet id, recipe count, string length, name, then the serializer ID.
  assert.equal(buffer[3 + Buffer.byteLength('minecraft:iron_ingot')],15);
  const decoded = parser.parsePacketBuffer(buffer).data.params.recipes[0];
  assert.equal(decoded.type,'minecraft:smelting'); assert.equal(decoded.data.cookTime,200);
  assert.equal(JSON.stringify(registry.protocol),before);
});

test('empty sections do not exhaust search budget before a distant birch or deep ore', async () => {
  const registry=minecraftData('1.21.1'), world=new OMWorld(registry);
  for(let x=0;x<8;x++) world.columns.set(`${x},0`,new world.Chunk({minY:-64,worldHeight:384}));
  world.columns.get('7,0').setBlockStateId({x:1,y:64,z:1},registry.blocksByName.birch_log.defaultState);
  world.columns.get('0,0').setBlockStateId({x:1,y:-54,z:1},registry.blocksByName.deepslate_diamond_ore.defaultState);
  for(const [group,name] of [['#logs','minecraft:birch_log'],['#ores','minecraft:deepslate_diamond_ore']]) {
    const found=await world.findBlocks({classes:[group],position:{x:.5,y:64,z:.5},radius:128,maxVisited:8192});
    assert.equal(found.blocks[0]?.name,name); assert.equal(found.truncated,false); assert.equal(found.visited,4096);
  }
  const absent=await world.findBlocks({classes:['#workstations'],position:{x:.5,y:64,z:.5},radius:128,maxVisited:1});
  assert.equal(absent.truncated,false);assert.equal(absent.visited,0);
});
