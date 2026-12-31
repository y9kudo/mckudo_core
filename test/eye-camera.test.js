import test from 'node:test';
import assert from 'node:assert/strict';
import {inflateSync} from 'node:zlib';
import {createEyeSensor,renderEyeFrame,eyeFramePNG,eyeFrameMap,createDefenseReactor} from '../overmindmc.js';
import {startDashboard} from '../src/dashboard.js';
const air={name:'air',shapes:[]},stone={name:'stone',boundingBox:'block'};
const camera=(blockAt=()=>air)=>({
  state:{position:{x:.5,y:64,z:.5},yaw:0,pitch:0,entityId:1,dimension:'minecraft:overworld'},
  entities:new Map(),world:{revision:0,blockAt},registry:{entitiesByName:{zombie:{height:2,width:.6}}}
});
const mob=(id,x,z)=>({id,position:{x,y:64,z},name:'zombie',kind:'mob'});
test('a projectile at the eye and the observing agent do not mask an entire frame',()=>{
  const c=camera(p=>p.z===4?stone:air);
  c.entities.set(1,mob('1',.5,.5));
  c.registry.entitiesByName.arrow={height:.5,width:.5};
  c.entities.set(8,{id:8,name:'arrow',kind:'projectile',position:{x:.5,y:65.52,z:.5}});
  assert.equal(renderEyeFrame(c).summary.focus.name,'stone');
  c.entities.get(8).position.z=2;
  assert.equal(renderEyeFrame(c).summary.focus.name,'arrow');
});
test('the eye samples partial shapes and the first visible surface with the Minecraft yaw convention',()=>{
  const c=camera(p=>p.z===2&&p.y===65?{name:'stone_slab',shapes:[[0,0,0,1,.5,1]]}:p.z===4?stone:p.x===-3?{name:'lava',shapes:[]}:air);
  const frame=renderEyeFrame(c,{width:41,height:21,range:8});
  assert.equal(frame.summary.focus.name,'stone');
  assert.equal(frame.summary.focus.distance,3.5);
  assert.equal(frame.depth[10*41+20],3.5);
  assert.equal(frame.palette[frame.labels[10*41+20]].name,'stone');
  assert.ok(frame.summary.blocks.some(r=>r.name==='stone_slab'));
  c.state.sneaking=true;
  assert.equal(renderEyeFrame(c).summary.focus.name,'stone_slab');
  c.state.yaw=90;
  assert.equal(renderEyeFrame(c).summary.focus.name,'lava');
  assert.equal(renderEyeFrame(c).summary.hazards[0].position.x,-3);
  c.state.pitch=90;
  assert.equal(renderEyeFrame(c).summary.focus.kind,'range');
});
test('a wall, missing world data and a nearer target occlude other entities without leaking labels',()=>{
  const c=camera(p=>p.z===3?stone:air);
  c.entities.set(3,mob(3,.5,6));c.entities.set(4,mob(4,.5,-5));
  const frame=renderEyeFrame(c);
  assert.deepEqual(frame.summary.entities,[]);
  assert.ok(!frame.palette.some(p=>p.kind==='entity'));
  c.world.blockAt=p=>p.z===3?null:air;
  const gap=renderEyeFrame(c);
  assert.equal(gap.summary.focus.kind,'unknown');
  assert.equal(gap.summary.entities.length,0);
  assert.ok(gap.summary.unknownFraction>0);
  c.world.blockAt=()=>air;
  c.entities.set(2,mob(2,.5,3));
  const near=renderEyeFrame(c);
  assert.deepEqual(near.summary.entities.map(e=>e.id),['2']);
  assert.equal(near.summary.focus.id,'2');
  assert.equal(near.summary.entities[0].x,.5);
});
test('the visual tracker measures approach, drops stale history and returns independent observations',()=>{
  let now=0;
  const c=camera();c.entities.set(2,mob(2,.5,6));
  const s=createEyeSensor(c,{clock:()=>now});
  const v=s.read();
  v.entities.length=0;
  assert.equal(s.read().entities.length,1);assert.equal(s.snapshot().frames,1);
  c.entities.get(2).position.z--;
  now=500;
  assert.equal(s.read().entities[0].closingSpeed,2);
  c.state.dimension='minecraft:the_nether';
  now=700;
  assert.equal(s.read().entities[0].closingSpeed,undefined);
  c.state.position=null;
  assert.equal(s.read(),null);
  assert.equal(s.snapshot().view,null);
  assert.deepEqual(renderEyeFrame(c),{status:'waiting'});
  assert.throws(()=>renderEyeFrame(c,{width:5000}),/Eye camera/);
});
test('vision favors a visible approaching threat while immediate and occluded cases keep local safeguards',()=>{
  const a=createDefenseReactor();
  const o={dimension:'minecraft:overworld',self:{position:{x:0,y:64,z:0},health:20},entities:[
    {...mob('a',0,-5),visible:true,hostile:true},
    {...mob('b',0,5.5),visible:true,hostile:true,onScreen:{x:.5,closingSpeed:4}}
  ]};
  assert.equal(a.react(o).action.args.entityId,'b');
  o.entities[1].visible=false;
  assert.equal(a.react(o).action.args.entityId,'a');
  o.entities[1].visible=true;o.entities[0].position.z=-2.8;o.entities[1].position.z=3.1;
  assert.equal(a.react(o).action.args.entityId,'a');
});
test('RGB and depth export valid PNG scanlines without a graphics process',()=>{
  const frame=renderEyeFrame(camera(p=>p.z===3?stone:air),{width:9,height:5});
  const b=eyeFramePNG(frame),d=eyeFramePNG(frame,{depth:true});
  assert.notDeepEqual(b,d);
  for(const bytes of [b,d]){
    assert.equal(bytes.subarray(1,4).toString(),'PNG');
    assert.equal(bytes.readUInt32BE(16),9);
    assert.equal(bytes.readUInt32BE(20),5);
    const raw=inflateSync(bytes.subarray(41,41+bytes.readUInt32BE(33)));
    assert.equal(raw.length,5*28);assert.equal(raw[0],0);
    if(bytes===b)assert.deepEqual([...raw.subarray(1,28)],[...frame.color.subarray(0,27)]);
  }
});
test('pixel inspection preserves occlusion and distinguishes unknown, visible and clear rays',()=>{
  const client=camera(p=>p.z===2&&p.x===0?stone:p.x<0?undefined:air);
  client.entities.set(7,{name:'zombie',position:{x:.5,y:64,z:4},id:7});
  const frame=renderEyeFrame(client,{width:13,height:7,range:12});
  const map=eyeFrameMap(frame),pixels=Buffer.from(map.samples,'base64');
  assert.equal(pixels.length,13*7*4);
  assert.equal(map.legend.some(e=>e.name==='zombie'),false);
  for(let i=0;i<frame.labels.length;i++){
    const sample=map.legend[pixels.readUInt16LE(i*4)];
    const entry=frame.palette[frame.labels[i]];
    assert.deepEqual(sample,{kind:entry.kind,name:entry.name});
    assert.equal(pixels.readUInt16LE(i*4+2),entry.kind==='unknown'?0:Math.round(frame.depth[i]*100));
  }
  assert.throws(()=>eyeFrameMap({status:'waiting'}),/frame/i);
  assert.throws(()=>eyeFrameMap({...frame,labels:new Uint16Array(0)}),/frame/i);
});
test('the local dashboard returns bounded first-person frames with a matching depth plane',async t=>{
  const c=camera(p=>p.z===3?stone:air);
  const manager={snapshot:()=>({agents:[],log:[]}),eyeFrame:(name,options)=>renderEyeFrame(c,options),close:async()=>{}};
  const dashboard=await startDashboard({port:0,manager});
  t.after(()=>dashboard.close());
  const response=await fetch(new URL('/api/eyes?name=Test',dashboard.url));
  assert.equal(response.status,200);
  const view=await response.json();
  assert.equal(view.summary.focus.name,'stone');
  assert.equal(Buffer.from(view.color,'base64').length,97*55*3);
  assert.equal(Buffer.from(view.depth,'base64').length,97*55);
  const bytes=Buffer.from(view.map.samples,'base64'),offset=4*(27*97+48);
  assert.equal(bytes.length,97*55*4);
  assert.equal(view.map.legend[bytes.readUInt16LE(offset)].name,view.summary.focus.name);
  assert.equal(bytes.readUInt16LE(offset+2)/100,view.summary.focus.distance);
});
