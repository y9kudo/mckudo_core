import test from 'node:test';
import assert from 'node:assert/strict';
import {OMConnect} from '../omconnect/index.js';
import {stepPhysics} from '../packages/omconnect/src/physics.js';
import {executeSwim} from '../packages/omconnect/src/swimming.js';
import {predictFallLanding,planPearlEscape,decideFallRescue} from '../packages/omconnect/src/fall-safety.js';

const stone={name:'end_stone',boundingBox:'block',shapes:[[0,0,0,1,1,1]]};
const air={name:'air',boundingBox:'empty',shapes:[]};
const island=p=>p.y<=63&&p.x>=6&&p.x<=14&&p.z>=-4&&p.z<=4?stone:air;
const ground=p=>p.y<=63?stone:air;

test('fall prediction separates a reachable surface from an End void',()=>{
  const state={position:{x:8.5,y:75,z:.5},velocity:{x:0,y:-.5,z:0},onGround:false};
  const landing=predictFallLanding(state,island);
  assert.ok(landing);assert.equal(landing.position.y,64);assert.ok(landing.ticks<30);
  assert.equal(predictFallLanding({...state,position:{x:0,y:75,z:.5}},island),null);
});

test('the fall ray stops at open water above a dry cave and never interrupts a planned swim',async()=>{
  const water={name:'water',boundingBox:'empty',shapes:[],getProperties:()=>({level:0})};
  const state={dimension:'minecraft:overworld',position:{x:1.91,y:79.766,z:.36},
    velocity:{x:.19,y:-.23,z:0},onGround:false,health:20};
  for(const liquid of [water,{...water,name:'kelp'}]){
    const sea=p=>p.y>=63?air:p.y>=45?liquid:p.y>38?air:stone;
    assert.equal(predictFallLanding(state,sea),null,'an underground cavity is not a landing');
    assert.equal(decideFallRescue(state,sea,{water_bucket:1,ender_pearl:1},{highestY:80}),null);
    const wet={...state,position:{...state.position,y:56},environment:{medium:'water'}};
    assert.equal(decideFallRescue(wet,sea,{water_bucket:1}),null);
    const c=new OMConnect();
    c.world.blockAt=sea;
    c.inventory.slots[36]={name:'water_bucket',item:'minecraft:water_bucket',count:1,slot:36};
    c.fallSafety.highestY=80;
    c.state=wet;
    c.execute=async()=>assert.fail('unexpected rescue');
    c.tickFallSafety();
    assert.equal(c.fallSafety.highestY,56);
    assert.equal(c.fallSafety.active,null);
  }
  const dry=p=>p.y<=38?stone:air;
  assert.equal(decideFallRescue(state,dry,{water_bucket:1}).skill,'waterClutch');
});

test('the gap above the liquid surface at a bank is not a void that needs a pearl',()=>{
  const water={name:'water',boundingBox:'empty',shapes:[],getProperties:()=>({level:0})};
  const state={position:{x:26.695,y:63.934,z:.667},velocity:{x:.1167,y:-.2013,z:-.0032},
    health:20,onGround:false,dimension:'minecraft:overworld',environment:{medium:'air'}};
  const bank=p=>p.y>=64?air:p.x>=27?stone:water;
  const items={water_bucket:1,ender_pearl:1};
  assert.equal(decideFallRescue(state,bank,items,{highestY:64.108}),null);
  const edge=p=>p.x>=27&&p.y<=63?stone:air;
  assert.equal(decideFallRescue(state,edge,items,{highestY:64.108}).skill,'escapePearl');
});

test('combat and shield handling cannot disable buoyancy after an interrupted surface crossing',()=>{
  const c=new OMConnect();
  c.state={...c.state,health:20,dimension:'minecraft:overworld',onGround:false,
    position:{x:.5,y:55,z:.5},environment:{medium:'water'}};
  c.control={x:.3,z:-.1,jump:false,sneak:true,sprint:false};
  for(const skill of ['combat','guard','shoot','evade','wait',null]){
    c.pending=skill?{skill,action:{skill,args:{}}}:null;
    const control=c.physicsInput();
    assert.equal(control.jump,true);
    assert.equal(control.sneak,false);
    assert.equal(control.x,.3);
    assert.equal(control.z,-.1);
  }
  assert.equal(c.control.jump,false,'the caller still owns its original controls');
  c.pending={skill:'swim',action:{skill:'swim',args:{}}};
  assert.equal(c.physicsInput().jump,false,'explicit underwater routes can descend');
  c.pending=null;
  c.state.environment.medium='air';
  assert.equal(c.physicsInput().jump,false);
  c.state.environment.medium='water';
  c.options.fallSafety=false;
  assert.equal(c.physicsInput().jump,false);
});

test('a real fall-safety tick over an ocean cave allows the crossing and recovers from a midair interruption',async()=>{
  const water={name:'water',boundingBox:'empty',shapes:[],getProperties:()=>({level:0})};
  const read=p=>p.x<=0&&p.y===79?stone:p.y>=63?air:p.x>=35||p.y<=38?stone:p.y>=45?water:air;
  for(const interrupt of [false,true]){
    const c=new OMConnect();
    c.world.blockAt=read;
    c.inventory.slots[36]={name:'water_bucket',item:'minecraft:water_bucket',count:1,slot:36};
    Object.assign(c.state,{position:{x:.44,y:80,z:.35},velocity:{x:.09,y:0,z:0},onGround:true,health:20,food:20,dimension:'minecraft:overworld'});
    c.pending={skill:'swim'};
    let ticks=0,breath=0,interrupted=false,low=80;
    const rescues=[];
    c.execute=async action=>{rescues.push(action.skill);return {};};
    c.lookAt=()=>{};
    const tick=()=>{
      c.state=stepPhysics(c.state,c.physicsInput(),read);
      c.tickFallSafety();
      low=Math.min(low,c.state.position.y);
      if(c.state.position.y<61.4)breath++;
    };
    c.waitFor=async check=>{
      while(!check()){
        tick();
        if(++ticks>=650)throw Error('stalled');
        if(interrupt&&c.state.position.y<79.8){
          interrupted=true;
          throw Error('guard interrupted swim');
        }
      }
    };
    const run=executeSwim(c,{surface:true,dive:true,position:{x:35,y:63,z:0}},new AbortController().signal);
    if(interrupt){
      await assert.rejects(run,/guard interrupted/);
      c.pending={skill:'guard'};
      for(let n=0;n<200;n++)tick();
      assert.ok(interrupted&&c.state.position.y>61.4,'head above water while guarding');
    }else{
      await run;
      assert.equal(Math.floor(c.state.position.x),35);
      assert.equal(c.state.onGround,true);
    }
    assert.ok(low<61&&low>53);
    assert.ok(breath<80);
    assert.deepEqual(rescues,[]);
  }
});

test('pearl rescue targets only a broad observed island, never unknown or a single pillar',()=>{
  const state={position:{x:0,y:80,z:.5},velocity:{x:0,y:-.25,z:0},onGround:false};
  const plan=planPearlEscape(state,island);
  assert.ok(plan);assert.ok(plan.landing.x>=7&&plan.landing.x<=13);assert.equal(plan.impactBlock.y,63);
  assert.equal(planPearlEscape(state,()=>null),null);
  const pillar=p=>p.x===8&&p.z===0&&p.y<=63?stone:air;
  assert.equal(planPearlEscape(state,pillar),null);
});

test('fall reactor chooses water over ground and a pearl over the void',()=>{
  const state={position:{x:8.5,y:75,z:.5},velocity:{x:0,y:-.5,z:0},onGround:false,health:20,dimension:'minecraft:the_end'};
  assert.equal(decideFallRescue(state,ground,{water_bucket:1,ender_pearl:1},{highestY:78}).skill,'waterClutch');
  const voidState={...state,position:{x:0,y:80,z:.5},velocity:{x:0,y:-.25,z:0}};
  const rescue=decideFallRescue(voidState,island,{ender_pearl:1},{highestY:80});
  assert.equal(rescue.skill,'escapePearl');assert.ok(rescue.plan.ticks<36);
  const knocked={...state,velocity:{x:.8,y:-.3,z:-.8}};
  assert.equal(decideFallRescue(knocked,ground,{water_bucket:1,ender_pearl:1},{highestY:90}).skill,'escapePearl');
  assert.equal(decideFallRescue({...state,onGround:true},ground,{water_bucket:1},{highestY:78}),null);
});

test('the five health cost of an emergency pearl cannot displace a survivable water landing',()=>{
  const state={position:{x:8.5,y:75,z:.5},velocity:{x:.8,y:-.3,z:-.8},health:4.7,
    onGround:false,dimension:'minecraft:the_end'};
  const items={water_bucket:1,ender_pearl:1};
  assert.equal(decideFallRescue(state,ground,items,{highestY:90})?.skill,'waterClutch');
  const edge={...state,position:{x:0,y:80,z:.5},velocity:{x:0,y:-.25,z:0}};
  assert.equal(decideFallRescue(edge,island,items),null);
  assert.equal(planPearlEscape({...edge,health:5},island),null);
  assert.ok(planPearlEscape({...edge,health:6},island));
});

test('normal ladder contact never interrupts a climb to waste an ender pearl',()=>{
  const state={position:{x:98.595,y:52.992,z:1.502},velocity:{x:0,y:-.225,z:0},onGround:false,health:20,dimension:'minecraft:the_end',environment:{contacts:['air','ladder']}};
  assert.equal(decideFallRescue(state,()=>air,{water_bucket:1,ender_pearl:16},{highestY:54}),null);
});

test('OMConnect dispatches emergency actions at higher priority than movement',async()=>{
  const c=new OMConnect({username:'Avery07'});const dispatched=[];
  c.state={...c.state,status:'ready',position:{x:8.5,y:75,z:.5},velocity:{x:0,y:-.5,z:0},health:20,onGround:false,dimension:'minecraft:the_end'};
  c.world.blockAt=ground;c.inventory.slots[36]={name:'water_bucket',item:'minecraft:water_bucket',count:1,slot:36};
  c.execute=async(action,options)=>{dispatched.push({action,options});return {ok:true};};
  c.tickFallSafety();await c.fallSafety.active;
  assert.equal(dispatched.length,1);assert.equal(dispatched[0].action.skill,'waterClutch');assert.equal(dispatched[0].options.priority,1500);
});

test('water clutch places and recovers water after confirmed landing',async()=>{
  const c=new OMConnect({username:'Avery07',fallSafety:false});let water=false;const placements=[];
  c.state={...c.state,status:'ready',position:{x:8.5,y:66.5,z:.5},velocity:{x:0,y:-.5,z:0},health:20,onGround:false,dimension:'minecraft:the_end'};
  c.client={state:'play'};c.world.blockAt=p=>p.y===64&&water?{name:'water',boundingBox:'empty',shapes:[]}:ground(p);
  c.inventory.slots[36]={name:'water_bucket',item:'minecraft:water_bucket',count:1,slot:36};
  c.write=(name,packet)=>{
    if(name!=='block_place')return;
    placements.push(packet);
    if(!water){water=true;c.inventory.slots[36]={name:'bucket',item:'minecraft:bucket',count:1,slot:36};queueMicrotask(()=>{c.emit('block',{});c.state.onGround=true;c.emit('physics',c.state.position);});}
    else{water=false;c.inventory.slots[36]={name:'water_bucket',item:'minecraft:water_bucket',count:1,slot:36};queueMicrotask(()=>c.emit('inventory',{}));}
  };
  const result=await c.execute({skill:'waterClutch'});
  assert.equal(result.waterPlaced,true);assert.equal(result.recovered,true);
  assert.equal(placements.length,2);assert.deepEqual(placements[0].location,{x:8,y:63,z:0});
});

test('emergency pearl action sends one use packet only after a checked landing exists',async()=>{
  const c=new OMConnect({username:'Avery07',fallSafety:false});const packets=[];
  c.state={...c.state,status:'ready',position:{x:0,y:80,z:.5},velocity:{x:0,y:-.25,z:0},health:20,onGround:false,dimension:'minecraft:the_end'};
  c.client={state:'play'};c.world.blockAt=island;
  c.inventory.slots[36]={name:'ender_pearl',item:'minecraft:ender_pearl',count:2,slot:36};
  c.write=(name,packet)=>{packets.push({name,packet});if(name==='use_item'){c.inventory.slots[36].count--;queueMicrotask(()=>c.emit('inventory',{}));}};
  const result=await c.execute({skill:'escapePearl'});
  assert.equal(result.thrown,true);assert.equal(result.landingConfirmed,false);
  assert.equal(packets.filter(p=>p.name==='use_item').length,1);
  c.state.health=4.7;
  await assert.rejects(c.execute({skill:'escapePearl'}),/health/i);
  assert.equal(packets.filter(p=>p.name==='use_item').length,1);
  c.state.health=20;
  c.world.blockAt=()=>null;
  await assert.rejects(c.execute({skill:'escapePearl'}),/wide area/i);
  assert.equal(packets.filter(p=>p.name==='use_item').length,1);
});
