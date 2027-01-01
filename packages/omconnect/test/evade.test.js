import test from 'node:test';
import assert from 'node:assert/strict';
import {runAction} from '../src/actions.js';
import {OMConnect,stepPhysics} from '../index.js';
import {planRetreatExcavation,coveredRetreatGoals} from '../src/retreat.js';

const air={name:'air',boundingBox:'empty',shapes:[]};
const stone={name:'stone',boundingBox:'block',shapes:[[0,0,0,1,1,1]]};

test('evade takes a safe local step when a narrow passage has no full retreat route',async()=>{
  const controls=[];
  const c={state:{status:'ready',health:5,food:12,onGround:true,position:{x:.5,y:1,z:.5},velocity:{x:0,y:0,z:0}},
    entities:new Map(),world:{revision:0,blockAt:p=>p.y<1&&p.x>=0&&p.x<=2&&p.z===0?stone:air},
    set control(value){controls.push(value);},stopMovement(){controls.push({x:0,z:0,jump:false,sprint:false});}};
  const result=await runAction(c,{skill:'evade',args:{from:{x:-2,y:1,z:.5}}},new AbortController().signal);
  assert.equal(result.emergencyStep,true);
  assert.ok(controls.some(v=>v.x>0&&!v.sprint));
  assert.equal(controls.at(-1).x,0);
});
test('close creeper triggers immediate sprint rather than waiting for A*',async()=>{
  const controls=[];
  const c={state:{status:'ready',health:20,food:20,onGround:true,position:{x:.5,y:1,z:.5},velocity:{x:0,y:0,z:0}},
    entities:new Map([[7,{id:'7',name:'creeper',position:{x:-2,y:1,z:.5}}]]),world:{revision:0,blockAt:p=>p.y<1?stone:air},
    set control(value){controls.push(value);},stopMovement(){controls.push({x:0,z:0,jump:false,sprint:false});}};
  const result=await runAction(c,{skill:'evade',args:{from:{x:-2,y:1,z:.5},entityId:'7'}},new AbortController().signal);
  assert.equal(result.emergencyStep,true);
  assert.ok(controls.some(v=>v.x>0&&v.sprint));
});
test('an immediate sprint away from a hostile mob never runs into a second creeper',async()=>{
  const controls=[];
  const c={state:{status:'ready',health:5,food:18,onGround:true,position:{x:.5,y:1,z:.5},velocity:{x:0,y:0,z:0}},
    entities:new Map([[7,{id:7,name:'zombie',position:{x:-2,y:1,z:.5}}],[8,{id:8,name:'creeper',position:{x:5.2,y:1,z:.5}}]]),
    world:{revision:0,blockAt:p=>p.y<1?stone:air},
    set control(value){controls.push(value);},stopMovement(){controls.push({x:0,z:0,jump:false,sprint:false});}};
  const result=await runAction(c,{skill:'evade',args:{from:{x:-2,y:1,z:.5},entityId:'7'}},AbortSignal.timeout(3000));
  assert.equal(result.emergencyStep,true);
  assert.ok(controls.some(v=>Math.abs(v.z)>.9&&v.sprint));
  assert.ok(controls.every(v=>v.x<=.05));
});

test('a partial wall, unknown geometry and a second line of fire do not qualify as cover',()=>{
  const position={x:.5,y:1,z:.5},threat={id:7,name:'pillager',position:{x:-9.5,y:1,z:.5}};
  const second={id:8,name:'skeleton',position:{x:.5,y:1,z:-9.5}},goal={x:1,y:1,z:1};
  const safe=(wall,others=[])=>coveredRetreatGoals({position,threat,entities:[threat,...others],
    candidates:[goal],getBlock:p=>p.x===-1&&p.z===1?wall(p):air});
  assert.deepEqual(safe(()=>stone),[goal]);
  assert.deepEqual(safe(()=>null),[]);
  assert.deepEqual(safe(p=>p.y===1?stone:air),[]);
  assert.deepEqual(safe(()=>stone,[second]),[]);
  assert.deepEqual(safe(()=>stone,[{...second,kind:'player'}]),[goal]);
});
test('a sideways step around a corner can be safer than increasing the distance to a pillager',async()=>{
  const c=new OMConnect(),from={x:-9.5,y:1,z:.5};
  Object.assign(c.state,{status:'ready',dimension:'minecraft:overworld',health:5,food:16,onGround:true,
    yaw:0,pitch:0,position:{x:.5,y:1,z:.5},velocity:{x:0,y:0,z:0}});
  c.client={state:'play',write(){},end(){}};
  c.entities.set(7,{id:'7',name:'pillager',position:from});
  c.world.blockAt=p=>{
    if(p.x===-1&&p.z===1&&p.y<=3)return stone;
    return p.y<=0&&(p.z===0&&p.x>=0||p.z===1&&p.x===0)?stone:air;
  };
  const timer=setInterval(()=>{c.state=stepPhysics(c.state,c.control,c.world.blockAt);c.tickLook();c.emit('physics');},20);
  try{
    const result=await runAction(c,{skill:'evade',args:{from,entityId:'7',seekCover:true,digEscape:false}},AbortSignal.timeout(5000));
    assert.equal(result.ok,true);
    assert.deepEqual([Math.floor(c.state.position.x),Math.floor(c.state.position.z)],[0,1]);
  }finally{clearInterval(timer);await c.close();}
});
test('retreat takes a short pocket hidden from both archers before a long exposed run',async()=>{
  const c=new OMConnect(),from={x:-9.5,y:1,z:.5};
  Object.assign(c.state,{status:'ready',dimension:'minecraft:overworld',health:5,food:16,onGround:true,
    yaw:-90,pitch:0,position:{x:.5,y:1,z:.5},velocity:{x:0,y:0,z:0}});
  c.client={state:'play',write(){},end(){}};
  c.entities.set(7,{id:'7',name:'pillager',position:from});
  c.entities.set(8,{id:'8',name:'pillager',position:{x:.5,y:1,z:-9.5}});
  c.world.blockAt=p=>{
    if((p.x===-1&&p.z===1||p.x===1&&p.z===-1)&&p.y<=3)return stone;
    return p.y<=0&&(p.z===0&&p.x>=0||p.z===1&&p.x===1)?stone:air;
  };
  const timer=setInterval(()=>{c.state=stepPhysics(c.state,c.control,c.world.blockAt);c.tickLook();c.emit('physics');},20);
  try{
    const result=await runAction(c,{skill:'evade',args:{from,entityId:'7',seekCover:true,digEscape:false}},AbortSignal.timeout(5000));
    assert.equal(result.ok,true);
    assert.deepEqual([Math.floor(c.state.position.x),Math.floor(c.state.position.z)],[1,1]);
    assert.ok(c.navigationDebug.steps.every(s=>!['bridge','dig'].includes(s.kind)));
  }finally{clearInterval(timer);await c.close();}
});
test('retreat can follow fortress stairs from a lower tread to a landing above the ordinary search layer',async()=>{
  const c=new OMConnect(),stair=c.world.Block.fromProperties('nether_brick_stairs',
    {facing:'west',half:'bottom',shape:'straight',waterlogged:false},0);
  Object.assign(c.state,{status:'ready',dimension:'minecraft:the_nether',health:9,food:17,onGround:true,yaw:-90,pitch:0,
    position:{x:3.82,y:3.5,z:.5},velocity:{x:0,y:-.0784,z:0}});
  c.client={state:'play',write(){},end(){}};
  c.world.blockAt=p=>{
    if(p.z!==0)return stone;
    const y=Math.max(0,Math.min(6,6-p.x));
    if(p.y===y&&p.x>=0&&p.x<=6)return stair;
    return p.y<=y?stone:air;
  };
  const from={x:9.5,y:1,z:.5};
  c.entities.set(7,{id:7,name:'skeleton',position:from});
  const timer=setInterval(()=>{c.state=stepPhysics(c.state,c.control,c.world.blockAt);c.tickLook();c.emit('physics');},10);
  try{
    const result=await runAction(c,{skill:'evade',args:{from,entityId:'7',seekCover:true,digEscape:false}},AbortSignal.timeout(5500));
    assert.equal(result.ok,true);
    assert.equal(c.state.position.y,7);
    assert.ok(c.state.position.x<1);
    assert.ok(c.state.onGround);
    assert.ok(c.navigationDebug.steps.every(s=>!['dig','bridge'].includes(s.kind)));
  }finally{clearInterval(timer);await c.close();}
});

test('retreat can climb a one-block exit when every same-height destination is blocked',async()=>{
  const c=new OMConnect();Object.assign(c.state,{status:'ready',health:20,food:20,onGround:true,yaw:-90,pitch:0,position:{x:.5,y:1,z:.5},velocity:{x:0,y:0,z:0}});
  c.client={state:'play',write(){},end(){}};
  c.world.blockAt=p=>Math.floor(p.z)!==0||p.y<1||p.x>=1&&p.y<2?stone:air;
  c.entities.set(7,{id:7,name:'skeleton',position:{x:-6,y:1,z:.5}});
  const timer=setInterval(()=>{c.state=stepPhysics(c.state,c.control,c.world.blockAt);c.tickLook();c.emit('physics');},50);
  try{
    const result=await runAction(c,{skill:'evade',args:{from:{x:-6,y:1,z:.5},entityId:'7',seekCover:true}},AbortSignal.timeout(10000));
    assert.equal(result.ok,true);assert.equal(c.state.position.y,2);assert.ok(c.state.position.x>3);assert.ok(c.navigationDebug.steps.some(s=>s.kind==='jump'));assert.equal(c.metrics.routePlansReused,1);
  }finally{clearInterval(timer);await c.close();}
});

test('a wounded agent can execute a zero-damage escape down the only safe step',async()=>{
  const c=new OMConnect();Object.assign(c.state,{status:'ready',health:3.9067,food:17,onGround:true,yaw:-90,pitch:0,
    position:{x:.5,y:2,z:.5},velocity:{x:0,y:0,z:0}});
  c.client={state:'play',write(){},end(){}};
  c.world.blockAt=p=>p.z!==0||p.y<(p.x<1?2:1)?stone:air;
  c.entities.set(7,{id:7,name:'creeper',position:{x:-6,y:2,z:.5}});
  const timer=setInterval(()=>{c.state=stepPhysics(c.state,c.control,c.world.blockAt);c.tickLook();c.emit('physics');},25);
  try{
    const result=await runAction(c,{skill:'evade',args:{from:{x:-6,y:2,z:.5},entityId:'7',seekCover:true}},AbortSignal.timeout(5000));
    assert.equal(result.ok,true);assert.equal(c.state.position.y,1);assert.ok(c.state.position.x>3);
  }finally{clearInterval(timer);await c.close();}
});

test('an emergency route uses the support under the player footprint after a hit on a ledge',async()=>{
  const c=new OMConnect();Object.assign(c.state,{status:'ready',health:3.9,food:17,onGround:true,yaw:-90,pitch:0,
    position:{x:.5,y:2,z:1.005},velocity:{x:0,y:0,z:0}});
  c.client={state:'play',write(){},end(){}};
  c.world.blockAt=p=>p.z===0&&p.y<2?stone:air;
  c.entities.set(7,{id:7,name:'creeper',position:{x:-6,y:2,z:.5}});
  const timer=setInterval(()=>{c.state=stepPhysics(c.state,c.control,c.world.blockAt);c.tickLook();c.emit('physics');},25);
  try{
    const result=await runAction(c,{skill:'evade',args:{from:{x:-6,y:2,z:.5},entityId:'7',seekCover:true}},AbortSignal.timeout(5000));
    assert.ok(result.ok&&c.state.position.x>3);
    assert.equal(c.state.position.y,2);
    assert.equal(Math.floor(c.state.position.z),0);
  }finally{clearInterval(timer);await c.close();}
});

test('retreat uses a short supported uphill pocket even without a distant escape endpoint',async()=>{
  const c=new OMConnect();Object.assign(c.state,{status:'ready',health:20,food:20,onGround:true,yaw:-90,pitch:0,position:{x:.5,y:1,z:.5},velocity:{x:0,y:0,z:0}});
  c.client={state:'play',write(){},end(){}};
  c.world.blockAt=p=>Math.floor(p.z)!==0||p.y<1||p.x>=1&&p.y<2||p.x>=3?stone:air;
  c.entities.set(7,{id:7,name:'skeleton',position:{x:-6,y:1,z:.5}});
  const timer=setInterval(()=>{c.state=stepPhysics(c.state,c.control,c.world.blockAt);c.tickLook();c.emit('physics');},50);
  try{
    const result=await runAction(c,{skill:'evade',args:{from:{x:-6,y:1,z:.5},entityId:'7',seekCover:true}},AbortSignal.timeout(10000));
    assert.equal(result.ok,true);assert.equal(c.state.position.y,2);assert.ok(c.state.position.x>1);assert.ok(c.navigationDebug.steps.some(s=>s.kind==='jump'));
  }finally{clearInterval(timer);await c.close();}
});

test('an uphill retreat clears foliage overhead while preserving its support and respecting the mining budget',()=>{
  const leaves={...stone,name:'spruce_leaves'},head={x:0,y:3,z:0},key=p=>`${p.x},${p.y},${p.z}`;
  const getBlock=p=>key(p)===key(head)?leaves:p.z!==0||p.x<0||p.x>1||p.y<1||p.x===1&&p.y<2?stone:air;
  const options={position:{x:.5,y:1,z:.5},from:{x:-6,y:1,z:.5},getBlock,canDig:b=>b.name.endsWith('_leaves'),miningMs:()=>350};
  const plan=planRetreatExcavation(options);assert.deepEqual(plan.position,{x:1,y:2,z:0});assert.deepEqual(plan.dig,[head]);
  assert.equal(planRetreatExcavation({...options,maxMiningMs:200}),null);
  assert.equal(planRetreatExcavation({...options,canDig:()=>false}),null);
  assert.equal(planRetreatExcavation({...options,getBlock:p=>key(p)===key(head)?{...leaves,name:'lava'}:getBlock(p)}),null);
});
