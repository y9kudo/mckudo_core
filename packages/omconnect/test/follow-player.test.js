import test from 'node:test';
import assert from 'node:assert/strict';
import {runAction,OM_SKILLS} from '../src/actions.js';
const id='810d1a01-a2b3-4c47-b3ce-e1ce3ba88da9';
const ground={name:'stone',boundingBox:'block',shapes:[[0,0,0,1,1,1]]},air={name:'air',shapes:[]};
function setup(){
  const peer={uuid:id,kind:'player',gameMode:0,id:'2',position:{x:6,y:64,z:.5}};
  let ticks=0;
  const c={state:{entityId:1,status:'ready',dimension:'minecraft:overworld',health:20,food:20,
    onGround:true,yaw:-90,position:{x:.5,y:64,z:.5}},world:{blockAt:p=>p.y<64?ground:air},
    players:{entity:value=>value===id?peer:null},entities:new Map([[2,peer]]),
    lookAt(target){c.aim=target;},stopMovement(){c.control={x:0,z:0};},
    waitFor:async(fn,{signal})=>{
      signal.throwIfAborted();
      c.frame?.(++ticks);
      assert.ok(ticks<=32);
    }};
  const follow=(args={},signal=new AbortController().signal)=>runAction(c,{skill:'followPlayer',args:{uuid:id,durationMs:2700,...args}},signal);
  return {c,peer,follow};
}
test('live following steers from fresh player positions and stops short of the avatar',async()=>{
  assert.ok(OM_SKILLS.includes('followPlayer'));
  const {c,peer,follow}=setup();
  c.frame=n=>{
    if(n===1){assert.ok(c.control.x>.9);peer.position={x:.5,y:64,z:6};}
    if(n===2){assert.ok(c.control.z>.9);peer.position.z=3;}
  };
  assert.equal((await follow()).reason,'near');
  assert.deepEqual(c.control,{x:0,z:0});
  assert.equal(c.aim.z,6);
});
test('a missing player, a new pit or a change of world stops movement before the next step',async()=>{
  for(const reason of ['lost','terrain','dimension']){
    const {c,follow}=setup();
    c.frame=n=>{
      assert.equal(n,1);
      if(reason==='lost')c.players.entity=()=>null;
      if(reason==='terrain')c.world.blockAt=p=>p.x===1?null:p.y<64?ground:air;
      if(reason==='dimension')c.state.dimension='minecraft:the_nether';
    };
    assert.equal((await follow()).reason,reason);
    assert.deepEqual(c.control,{x:0,z:0});
  }
});
test('fast following tolerates a jumping partner and only jumps with a clear runway',async()=>{
  const {c,peer,follow}=setup();
  peer.position={x:11,y:65.23,z:.5};
  c.frame=n=>{
    if(n===1){
      assert.equal(c.control.jump,true);
      c.state.onGround=false;c.state.sprinting=true;c.state.position.y=64.42;
    }else if(n===2){
      assert.equal(c.control.jump,false);
      assert.ok(c.control.x>.8);
      c.state.onGround=true;c.state.position.y=64;
      c.world.blockAt=p=>p.y<64||p.y===66&&p.x===3?ground:air;
    }else{
      assert.equal(c.control.jump,false);
      peer.position.x=3;
    }
  };
  const result=await follow();
  assert.equal(result.ticks,3);
  assert.equal(result.reason,'near');
});

test('follow segments honor cancellation and reject unbounded durations or a player name',async()=>{
  const {c,follow}=setup();
  await assert.rejects(follow({durationMs:90000}),/duration/);
  await assert.rejects(follow({uuid:'Alex'}),/UUID/);
  const stop=new AbortController();c.frame=()=>stop.abort(new Error('hold here'));
  await assert.rejects(follow({},stop.signal),/hold here/);
  assert.deepEqual(c.control,{x:0,z:0});
});
