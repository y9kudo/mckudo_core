import test from 'node:test';
import assert from 'node:assert/strict';
import {OMConnect} from '../index.js';
import {planRoute} from '../src/navigation.js';
import {stepPhysics} from '../src/physics.js';
import {executeNavigate,safeCorridor} from '../src/movement.js';
import {groundKey,groundCost,comfortableChord} from '../src/ground-preference.js';
import {groundIntent,applyGroundIntent,forwardIndex} from '../src/ground-steering.js';
import {walkTarget} from '../src/route-cursor.js';

const air={name:'air',boundingBox:'empty',shapes:[]};
const stone={name:'stone',boundingBox:'block',shapes:[[0,0,0,1,1,1]]};
const flat=p=>p.y<1?stone:air;
const ridge=p=>p.z===0?flat(p):air;
const point=(x,z=0,y=1)=>({x,y,z});
const walk=(x,z=0)=>({kind:'walk',position:point(x,z)});
const state=()=>({position:point(.5,.5),velocity:point(.12,0,-.0784),yaw:-90,pitch:0,
  health:20,food:20,status:'ready',onGround:true});
const lane={x:1,z:0,sprint:true,jump:true};
function preview(overrides={}) {
  const options={state:state(),from:point(0),to:point(1),kind:'walk',continuing:true,
    next:walk(1,1),allowCurve:true,getBlock:flat,...overrides};
  return groundIntent({...options,corridor:(p,d,l)=>safeCorridor(p,d,l,options.getBlock)});
}

test('natural routes leave a cliff margin and do not cut back across the exposed lane',()=>{
  const terrain=p=>p.z<0?air:flat(p);
  const route=style=>planRoute({start:point(0),goal:point(10),getBlock:terrain,
    edgeCost:groundCost({options:{movementStyle:style}},terrain)});
  const classic=route('classic'), natural=route('natural');
  assert.equal(classic.status,'planned');
  assert.equal(natural.status,'planned');
  assert.ok(classic.steps.every(s=>s.position.z===0));
  assert.ok(natural.steps.slice(1,-2).every(s=>s.position.z>0));
  assert.equal(comfortableChord(point(.5,.5),lane,10,terrain),false);
  assert.equal(comfortableChord(point(.5,1.5),lane,9,terrain),true);
});

test('one search combines learned costs with terrain and temporary failed-approach costs',()=>{
  const client={navigationPolicy:{cost:()=>2}};
  const cost=groundCost(client,flat,new Set([groundKey(point(1))]));
  assert.equal(cost(point(0),point(1),'walk'),18);
  assert.equal(groundCost(client,flat)(point(0),point(1),'walk'),2);
  assert.ok(groundCost(client,ridge)(point(0),point(1),'walk')>2);
  assert.throws(()=>groundCost({navigationPolicy:{cost:()=>NaN}},flat)(point(0),point(1),'walk'),/edgeCost/);
  assert.throws(()=>new OMConnect({movementStyle:'impossible'}),/movementStyle/);
});

test('the eyes lead the turn, feet use only a supported tangent and commitments keep the original lane',()=>{
  const curved=preview();
  assert.equal(curved.mode,'turn');
  assert.ok(curved.look.z>.5 && curved.aim.z>.5 && curved.aim.z<.8);
  assert.equal(preview({allowCurve:false}).aim.z,.5);
  assert.equal(preview({getBlock:ridge}).aim.z,.5);
  const turning=applyGroundIntent(lane,curved,state());
  assert.equal(turning.jump,false);
  assert.equal(turning.sprint,false);
  assert.ok(turning.x<1);
  assert.equal(lane.x,1);
});

test('a higher takeoff and a lower landing change pitch without reversing a fall',()=>{
  const climb=preview({kind:'jump',to:point(1,0,2)});
  assert.ok(climb.look.y>2.62);
  const fall=preview({kind:'drop',to:point(1,0,-1),state:{...state(),position:point(1.7,.5,0),onGround:false}});
  assert.ok(fall.look.y<1.62);
  assert.ok(fall.look.x>1.7);
});

test('momentum controls braking and poor alignment prevents sprint jumping',()=>{
  const base={next:null,continuing:false};
  const slow={...state(),position:point(.8,.5),velocity:point(0,0,0)};
  const fast={...slow,velocity:point(.2,0,0)};
  const a=applyGroundIntent(lane,preview({...base,state:slow}),slow);
  const b=applyGroundIntent(lane,preview({...base,state:fast}),fast);
  assert.ok(b.x<a.x);
  assert.equal(b.jump,false);
  const off={...state(),yaw:90};
  assert.ok(applyGroundIntent(lane,preview({state:off,next:null}),off).x<.2);
  assert.equal(applyGroundIntent(lane,preview({next:null}),{...slow,health:5}).jump,false);
});

test('a long flat run uses one corridor check and passes only cells behind its body',()=>{
  const route=Array.from({length:20},(_,i)=>walk(i+1));
  let calls=0;
  assert.equal(walkTarget(state(),route,0,()=>{calls++;return true;}),15);
  assert.equal(calls,1);
  assert.equal(forwardIndex(route,0,15,point(6.7,.5)),5);
  assert.equal(forwardIndex([walk(0),walk(-1),walk(-2)],0,2,point(-1.3,.5)),2);
});

function simulation(getBlock,observe) {
  const c=new OMConnect();
  Object.assign(c.state,state(),{velocity:point(0,0,-.0784)});
  c.client={state:'play',write(){},end(){}};
  c.world.blockAt=getBlock;
  const timer=setInterval(()=>{
    c.state=stepPhysics(c.state,c.control,getBlock);
    c.tickLook();
    c.emit('physics');
    observe(c);
  },25);
  return {c,close:async()=>{clearInterval(timer);await c.close();}};
}
const run=(c,x)=>executeNavigate(c,{...point(x),range:0,bridge:false,sprintJump:false},AbortSignal.timeout(8000));

test('actual input crouches along a narrow ridge and releases at the destination',async()=>{
  const samples=[];
  const {c,close}=simulation(ridge,client=>samples.push({...client.control,y:client.state.position.y}));
  try {
    assert.equal((await run(c,4)).ok,true);
    assert.ok(samples.some(s=>s.sneak && s.x>0));
    assert.ok(samples.every(s=>!s.sprint && !s.jump && s.y===1));
    assert.equal(c.control.sneak,false);
    assert.equal(Math.floor(c.state.position.x),4);
  } finally {await close();}
});

test('a passing player gets a short yield and a closed door behind the bot does not restart the route',async()=>{
  let entered=false,yielded=false,closed=false;
  const terrain=p=>closed && p.x===1 && p.z===0 ? stone : flat(p);
  const {c,close}=simulation(terrain,client=>{
    if(!entered && client.state.position.x>1){
      entered=true;
      client.entities.set(12,{id:12,kind:'player',position:point(4.5,.5)});
    }
    if(client.navigationDebug?.steering?.mode==='yield'){
      yielded=true;
      client.entities.delete(12);
    }
    if(client.state.position.x>3.5)closed=true;
  });
  try {
    assert.equal((await run(c,7)).ok,true);
    assert.ok(entered && yielded && closed);
    assert.equal(c.metrics.navigationReplans??0,0);
    assert.equal(c.control.x,0);
  } finally {await close();}
});

test('support change during a single ungrounded contact sample waits for landing before a replan',async()=>{
  const abort=new AbortController(),c=new OMConnect();
  Object.assign(c.state,state(),{velocity:point(0,0,0)});
  let wall=false,landed=false,replanned=false,timer;
  c.world.blockAt=p=>wall&&p.x===3&&p.z===0?stone:flat(p);
  c.lookAt=()=>{
    wall=true;
    c.state.onGround=false;
    c.state.velocity.y=-.0784;
    timer=setTimeout(()=>{landed=true;c.state.onGround=true;},65);
  };
  c.on('navigationReplan',()=>{replanned=landed;abort.abort();});
  try {
    await assert.rejects(executeNavigate(c,{...point(6),range:0,bridge:false},AbortSignal.any([abort.signal,AbortSignal.timeout(2000)])),{name:'AbortError'});
    assert.equal(replanned,true);
    assert.equal(c.control.x,0);
  } finally {clearTimeout(timer);await c.close();}
});
