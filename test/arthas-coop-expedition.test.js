import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createEndExpedition, createMinecraftBrain } from '../overmindmc.js';
import { createOMConnect } from '../omconnect/index.js';

test('an opt-in companion pauses the scenario itself and preserves the checkpoint on return',async()=>{
  const client=createOMConnect({username:'ArthasV1'}),dimension='minecraft:overworld';
  const scenario={schemaVersion:1,name:'Resume',steps:[
    {id:'arrival',type:'travel',dimension},{id:'supply',type:'resources',targets:{'minecraft:arrow':32}}]};
  const exp=createEndExpedition({client,worldId:'joined',scenario,companion:{player:'Alex'}});
  const o={dimension,self:{position:{x:5,y:67,z:-3},health:20,food:20,freeInventorySlots:28,onGround:true},
    entities:[],inventory:{'minecraft:arrow':32},world:{sampledBlocks:[]},endgame:{}};
  try{
    const before=exp.controller.exportMemory();
    assert.equal(exp.companion.snapshot().mode,'solo');
    assert.equal(exp.companion,exp.brain.companion);
    exp.companion.setMode('follow');
    assert.equal(exp.controller.reactor.react(o).action,null);
    assert.deepEqual(exp.controller.exportMemory(),before);
    assert.equal(exp.snapshot().companion.mode,'follow');
    exp.companion.setMode('stay');
    assert.equal(exp.controller.reactor.react(o).action,null);
    assert.equal(exp.controller.snapshot().current,'arrival');
    exp.companion.setMode('solo');
    exp.controller.reactor.react(o);
    assert.equal(exp.controller.snapshot().status,'completed');
  }finally{await exp.brain.stop();await client.close();}
});
test('normal brains add no chat handler, opted-in brains attach on ready and release on stop',async()=>{
  const client=createOMConnect({username:'ArthasV1'});
  const wire=new EventEmitter();
  const plain=createMinecraftBrain({client,worldId:'single',survival:false});
  try{assert.equal(plain.companion,null);}finally{await plain.stop();}
  const brain=createMinecraftBrain({client,worldId:'single',companion:{player:'Alex',start:'stay'}});
  try{
    client.client=wire;
    client.emit('ready');client.emit('ready');
    assert.equal(wire.listenerCount('playerChat'),1);
    assert.ok(brain.companion.active());
    await brain.stop();
    assert.equal(wire.listenerCount('playerChat'),0);
    assert.equal(brain.companion.snapshot().attached,false);
  }finally{client.client=null;await brain.stop();await client.close();}
});
