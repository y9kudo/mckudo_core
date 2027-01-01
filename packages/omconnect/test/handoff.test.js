import test from 'node:test';
import assert from 'node:assert/strict';
import {runAction} from '../src/actions.js';
const recipient='810d1a01-a2b3-4c47-b3ce-e1ce3ba88da9';
function setup(){
  const p={uuid:recipient,kind:'player',id:'2',gameMode:0,position:{x:3,y:64,z:.5}};
  const stack={slot:36,name:'bread',type:1,raw:{components:[]},count:10};
  const air={name:'air',boundingBox:'empty',shapes:[]},ground={name:'grass_block',boundingBox:'block',shapes:[[0,0,0,1,1,1]]};
  const slots=[];slots[36]=stack;
  const c={state:{status:'ready',health:20,position:{x:.5,y:64,z:.5},onGround:true,entityId:1},sequence:0,
    inventory:{held:()=>stack,slots,count:()=>stack.count,items:()=>[stack]},containers:{},
    players:{entity:id=>id===recipient?p:null},world:{blockAt:v=>v.y<64?ground:air},
    entities:new Map([[2,p]]),lookAt:t=>{c.aim=t;},waitFor:async fn=>assert.ok(fn()),
    write:name=>{if(name==='block_dig')stack.count--;}};
  const send=(args={})=>runAction(c,{skill:'drop',args:{count:2,item:'bread',keep:8,recipient,...args}},new AbortController().signal);
  return {c,p,stack,send};
}
test('directed drops check the receiver before each unit and recheck after turning',async()=>{
  const {c,p,stack,send}=setup();
  c.waitForLook=async()=>{p.position.x=9;};
  await assert.rejects(send(),/handoff|partner/i);
  assert.equal(stack.count,10);
  p.position.x=3;
  c.waitForLook=async()=>{};
  c.waitFor=async fn=>{assert.ok(fn());p.position.x=12;};
  await assert.rejects(send(),/handoff|partner/i);
  assert.equal(c.aim.x,3);
  assert.equal(stack.count,9);
});
test('directed drops preserve named stacks, minimum counts and avoid uncertain ground',async()=>{
  const {c,stack,send}=setup();
  await assert.rejects(send({keep:9}));
  stack.raw.components.push({type:'custom_name'});
  await assert.rejects(send());
  stack.raw.components=[];
  const read=c.world.blockAt;
  c.world.blockAt=p=>Math.floor(p.x)===2&&p.y<64?null:read(p);
  await assert.rejects(send());
  assert.equal(stack.count,10);
  c.world.blockAt=read;
  assert.deepEqual(await send(),{ok:true,serverConfirmed:true,lost:2});
  assert.equal(stack.count,8);
});
