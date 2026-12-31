import test from 'node:test';
import assert from 'node:assert/strict';
import {fillEndFrame,ignitePortal,enterPortal} from '../src/portals.js';
import {planRoute,isAir} from '../src/navigation.js';
import {walkingCell} from '../src/ground-height.js';
import {stepPhysics} from '../src/physics.js';

test('a grounded player can clear the soul sand lip, never an unknown edge, a wall or fire',()=>{
  const air={name:'air',boundingBox:'empty',shapes:[]};
  const sand={name:'soul_sand',boundingBox:'block',shapes:[[0,0,0,1,.875,1]]};
  const stone={name:'soul_soil',boundingBox:'block',shapes:[[0,0,0,1,1,1]]};
  const start={position:{x:-.3,y:53.875,z:.5},velocity:{x:0,y:-.0784,z:0},onGround:true,food:20};
  const cross=(ground,obstruction=air,base=sand)=>stepPhysics(start,{x:1},p=>
    p.y===53?p.x<0?base:ground:p.y===54&&p.x===0?obstruction:air);
  const next=cross(stone);
  assert.equal(next.position.y,54);
  assert.ok(next.onGround&&next.position.x>-.3&&!next.horizontalCollision);
  for(const result of [cross(undefined),cross(stone,stone),cross(stone,{...air,name:'soul_fire'}),
    cross(stone,air,{...sand,name:'slab'})]){
    assert.equal(result.position.y,53.875);
    assert.ok(result.horizontalCollision);
  }
});

test('arrival on a soul sand shore allows walking without treating slabs or an unobserved face as ground',()=>{
  const start={x:0,y:54,z:0},goal={x:1,y:54,z:0};
  const clear={name:'air',boundingBox:'empty',shapes:[]};
  const portal={...clear,name:'nether_portal',diggable:false};
  const sand={name:'soul_sand',boundingBox:'block',shapes:[[0,0,0,1,.875,1]]};
  const obsidian={name:'obsidian',boundingBox:'block',shapes:[[0,0,0,1,1,1]]};
  const route=ground=>planRoute({start,goal,range:0,maxDistance:3,maxNodes:40,getBlock:p=>
    p.y===53?p.x===0?obsidian:ground:p.x===0&&p.z===0&&p.y>=54&&p.y<=56?portal:clear});
  assert.equal(route(sand).status,'planned');
  const actual={x:1.5,y:53.875,z:.5};
  assert.deepEqual(walkingCell(actual,()=>sand),goal);
  assert.equal(walkingCell(actual,()=>null).y,53);
  assert.equal(walkingCell({...actual,y:53.5},()=>sand).y,53);
  assert.equal(walkingCell(actual,()=>({...sand,name:'stone'})).y,53);
  assert.notEqual(route({...sand,name:'oak_slab'}).status,'planned');
  assert.notEqual(route({...sand,shapes:[]}).status,'planned');
  assert.notEqual(route(null).status,'planned');
});

test('stepping off recessed soul sand uses an orthogonal exit before turning',()=>{
  const start={x:0,y:54,z:0},goal={x:1,y:54,z:1};
  const air={name:'air',boundingBox:'empty',shapes:[]};
  const sand={name:'soul_sand',boundingBox:'block',shapes:[[0,0,0,1,.875,1]]};
  const stone={name:'stone',boundingBox:'block',shapes:[[0,0,0,1,1,1]]};
  const route=base=>planRoute({start,goal,range:0,maxDistance:3,maxNodes:40,
    getBlock:p=>p.y!==53?air:p.x===0&&p.z===0?base:stone});
  const exit=route(sand);
  assert.equal(exit.status,'planned');
  assert.equal(exit.steps.length,2);
  assert.equal(exit.steps[0].position.x+exit.steps[0].position.z,1);
  assert.deepEqual(exit.steps[1].position,goal);
  assert.equal(route(stone).steps.length,1);
});

test('a player already in a Nether portal can step out but general navigation cannot enter it',()=>{
  const portal={name:'nether_portal',boundingBox:'empty',shapes:[],diggable:false};
  const stone={name:'obsidian',boundingBox:'block',shapes:[[0,0,0,1,1,1]]};
  const clear={name:'air',boundingBox:'empty',shapes:[]};
  const start={x:0,y:64,z:0},goal={x:1,y:64,z:0};
  const read=p=>p.y===63?stone:p.x===0&&p.z===0&&p.y>=64&&p.y<67?portal:clear;
  const route=(a,b,getBlock=read)=>planRoute({start:a,goal:b,range:0,getBlock,maxNodes:100,maxDistance:3});
  assert.equal(isAir(portal),false);
  assert.equal(route(start,goal).status,'planned');
  assert.notEqual(route(goal,start).status,'planned');
  assert.notEqual(route(start,goal,p=>p.y===63?null:read(p)).status,'planned');
  assert.notEqual(route(start,goal,p=>p.y===65&&p.x===0?stone:read(p)).status,'planned');
  assert.notEqual(route(start,goal,p=>read(p)===portal?{...portal,name:'end_portal'}:read(p)).status,'planned');
});

function raisedPortal(){
  const stone={name:'stone',boundingBox:'block'},air={name:'air',boundingBox:'empty',shapes:[]};
  const c={state:{position:{x:.5,y:64,z:.5},dimension:'minecraft:overworld',status:'ready',onGround:true,health:20},
    world:{blockAt(p){
      if(p.x===0&&p.z===1&&p.y>=65&&p.y<=67)return {name:'nether_portal'};
      if(p.x===0&&p.z===1&&p.y===64)return {...stone,name:'obsidian'};
      if(p.x===0&&p.z===0)return p.y===63?stone:air;
      return null;
    }},lookAt(){},stopMovement(){}};
  return c;
}
test('a raised Nether entrance chooses the lowest portal voxel, jumps once and waits for the new dimension',async()=>{
  const c=raisedPortal(),controls=[];
  Object.defineProperty(c,'control',{set(value){controls.push(value);if(value.jump)c.state.dimension='minecraft:the_nether';}});
  const runtime={run:async()=>{}},args={x:0,y:67,z:1,dimension:'minecraft:the_nether'};
  const r=await enterPortal(c,args,new AbortController().signal,runtime);
  assert.equal(controls.length,1);
  assert.equal(controls[0].jump,true);
  assert.ok(controls[0].z>0);
  assert.equal(r.serverConfirmed,true);
  assert.equal(c.dimensionRequested,null);
});
test('an overhang above the jump or an unloaded approach prevents portal entry',async()=>{
  for(const ceiling of [{name:'stone',boundingBox:'block'},null]){
    const c=raisedPortal(),read=c.world.blockAt;
    c.world.blockAt=p=>p.x===0&&p.z===0&&p.y===67?ceiling:read(p);
    await assert.rejects(enterPortal(c,{x:0,y:65,z:1,dimension:'minecraft:the_nether'},new AbortController().signal,{run:async()=>{}}),/support|passage|approach/i);
    assert.equal(c.control,undefined);
  }
});

test('End frame insertion waits for a server block update, not just the click',async()=>{
  let eye=false,waited=false;const packets=[];
  const c={state:{dimension:'minecraft:overworld'},world:{blockAt:()=>({name:'end_portal_frame',getProperties:()=>({eye})})},sequence:0,
    stopMovement(){},lookAt(){},waitForLook:async()=>{},write:(n,p)=>packets.push({n,p}),waitFor:async check=>{assert.equal(check(),false);eye=true;assert.equal(check(),true);waited=true;}};
  const selected=[];const runtime={approach:async()=>{},select:async(c,n)=>selected.push(n)};
  const r=await fillEndFrame(c,{x:1,y:64,z:2},new AbortController().signal,runtime);
  assert.equal(r.serverConfirmed,true);assert.equal(waited,true);assert.deepEqual(selected,['ender_eye']);assert.equal(packets[0].n,'block_place');
});
test('portal actions reject unknown frames and inactive entrances without sending packets',async()=>{
  const c={state:{dimension:'minecraft:overworld'},world:{blockAt:()=>null},write:()=>assert.fail('No packet expected')},signal=new AbortController().signal;
  await assert.rejects(ignitePortal(c,{origin:{x:0,y:0,z:0}},signal,{}),/frame/);
  await assert.rejects(enterPortal(c,{x:0,y:0,z:0,dimension:'minecraft:the_end'},signal,{}),/not observed/);
});
