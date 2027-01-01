import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { executeCollect } from '../src/collection.js';

test('exhausted pickup positions yield early instead of idling for the full timeout', async()=>{
  const {c,args}=fixture();
  c.world.blockAt=()=>null;
  c.state.onGround=true;
  await assert.rejects(executeCollect(c,{...args,timeoutMs:6000},AbortSignal.timeout(3500),{navigate:assert.fail}),/approaches exhausted/);
  assert.equal(c.listenerCount('inventory'),0);
});

function fixture() {
  const c = new EventEmitter(); let count = 0;
  c.state = { status: 'ready', health: 20, position: { x: .5, y: 1, z: .5 } };
  c.inventory = { count: () => count };
  c.entities = new Map([[2, { id: '2', name: 'item', item: { name: 'birch_log' }, position: { x: 2.5, y: 1, z: .5 } }]]);
  c.world = { blockAt: p => p.y < 1 ? { name: 'stone', boundingBox: 'block', shapes: [[0, 0, 0, 1, 1, 1]] } : { name: 'air' } };
  c.stopMovement = () => { c.stopped = true; };
  return { c, give: () => { count++; c.emit('inventory'); }, args: { item: 'birch_log', entityId: '2', timeoutMs: 500 } };
}
test('collection cancels approach immediately when server inventory confirms pickup', async () => {
  const { c, give, args } = fixture(); let interrupted = false;
  const result = await executeCollect(c, args, new AbortController().signal, { navigate: async (_c, target, signal) => {
    assert.equal(target.bridge, false); assert.equal(target.maxDrop, 2);
    give(); interrupted = signal.aborted; signal.throwIfAborted();
  } });
  assert.equal(interrupted, true); assert.equal(result.gained, 1); assert.equal(result.serverConfirmed, true);
  assert.equal(c.listenerCount('inventory'), 0); assert.equal(c.stopped, true);
});
test('the collector stays in pickup range for delayed inventory confirmation',async()=>{
  const {c,give,args}=fixture();
  let attempts=0;
  const result=await executeCollect(c,{...args,timeoutMs:2000},new AbortController().signal,{navigate:async(_c,target)=>{
    attempts++;
    c.state.position={x:target.x+.5,y:target.y,z:target.z+.5};
    if(attempts===1)setTimeout(give,110);
  }});
  assert.equal(attempts,1);
  assert.equal(result.serverConfirmed,true);
  assert.equal(c.listenerCount('inventory'),0);
});
test('entity removal alone is failure; late inventory update can still confirm pickup', async () => {
  const first = fixture(); first.c.entities.clear();
  await assert.rejects(executeCollect(first.c, first.args, new AbortController().signal, { navigate: assert.fail }), /gone/);
  const second = fixture(); second.c.entities.clear();
  const result = executeCollect(second.c, second.args, new AbortController().signal, { navigate: assert.fail });
  await delay(60); second.give(); assert.equal((await result).gained, 1);
});
test('inventory confirmation at the deadline wins over route timeout', async () => {
  const { c, give, args } = fixture();
  const result = await executeCollect(c, { ...args, timeoutMs: 100 }, new AbortController().signal, { navigate: async () => {
    await delay(110); give(); throw new Error('movement timed out');
  } });
  assert.equal(result.serverConfirmed, true);
});
test('preemption is not swallowed by pickup and always removes listeners', async () => {
  const { c, args } = fixture(), abort = new AbortController();
  await assert.rejects(executeCollect(c, args, abort.signal, { navigate: async () => { abort.abort(new Error('defense')); throw abort.signal.reason; } }), /defense/);
  assert.equal(c.listenerCount('inventory'), 0); assert.equal(c.stopped, true);
});

test('a failed pickup approach tries a different reachable position instead of retrying the same one', async () => {
  const {c,give,args}=fixture(),attempts=[];
  const result=await executeCollect(c,args,new AbortController().signal,{navigate:async(_c,target)=>{
    const id=`${target.x},${target.y},${target.z}`;attempts.push(id);
    if(attempts.length===1)throw new Error('Player blocks this approach');
    assert.notEqual(id,attempts[0]);give();
  }});
  assert.equal(result.serverConfirmed,true);assert.equal(attempts.length,2);
});

test('a drop under the player gets time to arrive before any new walk',async()=>{
  const {c,give,args}=fixture();
  c.entities.get(2).position={x:.65,y:1.06,z:.35};
  c.state.onGround=true;
  let attempts=0;
  const task=executeCollect(c,{...args,timeoutMs:1500},AbortSignal.timeout(2500),{navigate:async()=>{attempts++;}});
  setTimeout(give,90);
  assert.equal((await task).serverConfirmed,true);
  assert.equal(attempts,0);
  assert.equal(c.listenerCount('inventory'),0);
});

test('unrelated world revisions and moving between stands do not restart a failed pickup circuit',async()=>{
  const {c,args}=fixture(),visited=[];
  const read=c.world.blockAt;
  c.world.revision=0;
  c.state.onGround=true;
  c.world.blockAt=p=>p.z===0&&p.x<=2?read(p):null;
  const task=executeCollect(c,{...args,timeoutMs:4500},AbortSignal.timeout(3500),{navigate:async(_,target)=>{
    visited.push(target.x);c.world.revision++;
    c.state.position={x:target.x+.5,y:target.y,z:target.z+.5};
    throw new Error('The item is not here');
  }});
  await assert.rejects(task,/approaches exhausted/);
  assert.deepEqual([...visited].sort(),[1,2]);
  assert.equal(c.listenerCount('inventory'),0);
});

test('an unreachable drop gets one shared search across all known pickup stands',async()=>{
  const {c,args}=fixture(),read=c.world.blockAt;
  c.state.onGround=true;
  c.entities.get(2).position.x=4.5;
  c.world.blockAt=p=>Math.abs(p.z)<=2&&p.x>=0&&p.x<=5&&p.x!==2?read(p):null;
  let views=0;
  c.world.createReadView=()=>{views++;return {blockAt:c.world.blockAt,isCurrent:()=>true};};
  await assert.rejects(executeCollect(c,{...args,timeoutMs:2200},AbortSignal.timeout(3000),{navigate:assert.fail}),/approaches exhausted/);
  assert.equal(views,1);
});

test('a drop rolling to a new cell during path search invalidates the old approach',async()=>{
  const {c,args,give}=fixture(),calls=[];
  c.world.createReadView=()=>{
    c.entities.get(2).position.x=5.5;
    return {blockAt:c.world.blockAt,isCurrent:()=>true};
  };
  const status=await executeCollect(c,args,new AbortController().signal,{navigate:async(_,target)=>{
    calls.push(target.x);give();
  }});
  assert.equal(status.serverConfirmed,true);
  assert.equal(calls.length,1);
  assert.ok(calls[0]>=4);
});
