import test from 'node:test';
import assert from 'node:assert/strict';
import {planTerrainAdvance} from '../src/terrain-advance.js';
import {createTerrainTraveller} from '../src/terrain-traveller.js';
import blockLoader from 'prismarine-block';
import minecraftData from 'minecraft-data';

const air={name:'air',boundingBox:'empty',shapes:[]};
const stone={name:'stone',boundingBox:'block',diggable:true};
const lava={name:'lava',boundingBox:'empty',shapes:[]};
const floor=p=>p.y<64?stone:air;
const start={x:0,y:64,z:0},goal={x:55,y:64,z:0};
const decision=(getBlock,options={})=>planTerrainAdvance({start,goal,getBlock,...options});
test('a supply detour reserves building stock and requires a nearby landing before extending a bridge',()=>{
  const position={x:.5,y:64,z:.5},dimension='minecraft:overworld';
  const registry=minecraftData('1.21.1'),Block=blockLoader(registry);
  for(const [width,available,allowed] of [[3,110,true],[4,108,true],[4,107,false],[1,104,false],[22,144,false]]){
    const terrain=p=>p.z!==0||p.x<0?null:p.y<(p.x>0&&p.x<=width?35:64)?stone:air;
    const items=()=>[{name:'cobblestone',count:64},{name:'dirt',count:available-64}];
    const client={state:{position,dimension,onGround:true},world:{blockAt:terrain,Block},registry,inventory:{items}};
    const o={dimension,self:{position,onGround:true,health:20,food:18},entities:[]};
    const travel=createTerrainTraveller({client});
    const move=travel.react(o,goal,{reserveBlocks:104}).action;
    assert.equal(move?.skill==='place',allowed,'width '+width+', stock '+available);
    assert.equal(travel.react(o,goal).action?.skill,'place','ordinary travel remains available');
  }
});
test('an enclosed mine may need a single support under the next headroom cut during a supply detour',()=>{
  const position={x:.5,y:64,z:.5},dimension='minecraft:overworld';
  const registry=minecraftData('1.21.1'),Block=blockLoader(registry);
  const cave=p=>p.z!==0||p.x<0?{...stone,name:'bedrock',diggable:false}:p.x===0?(p.y<64||p.y>65?stone:air):
    p.x===1?(p.y>=65||p.y<61?stone:air):stone;
  const client={state:{position,dimension,onGround:true},world:{blockAt:cave,Block},registry,
    inventory:{items:()=>[{name:'cobblestone',count:64},{name:'dirt',count:49}]}};
  const o={dimension,self:{position,onGround:true,health:20,food:18},entities:[]};
  const travel=createTerrainTraveller({client});
  const next=()=>travel.react(o,goal,{vertical:true,reserveBlocks:104}).action;
  assert.equal(travel.react(o,goal,{vertical:true}).action?.skill,'dig');
  assert.equal(next()?.skill,'dig');
  client.world.blockAt=p=>p.x===1&&p.y===65&&p.z===0?air:cave(p);
  assert.equal(next()?.skill,'place');
  client.world.blockAt=p=>p.x===1&&p.y>=65&&p.z===0?air:cave(p);
  assert.equal(next()?.skill,'place','the adjacent staircase may already be open above the cut');
  client.inventory.items=()=>[{name:'cobblestone',count:64},{name:'dirt',count:40}];
  assert.notEqual(next()?.skill,'place');
});
test('a traveller waking on a bed uses only a dry shared edge to step off it',()=>{
  const Block=blockLoader(minecraftData('1.21.1')),position={x:.5,y:63.5625,z:.5};
  const dimension='minecraft:overworld';
  for(const problem of ['none','occupied','unseen','lava','other player','low roof','slab','wrong height','sleeping']){
    const bed=Block.fromProperties('white_bed',{occupied:problem==='occupied'},0);
    const read=p=>{
      if(p.z!==0||p.x<0||p.x>1)return stone;
      if(p.y===63&&p.x===0)return problem==='slab'?{...bed,name:'oak_slab'}:bed;
      if(p.x===1&&p.y===63)return problem==='unseen'?null:problem==='lava'?lava:stone;
      if(p.x===1&&p.y===65&&problem==='low roof')return stone;
      return p.y===64||p.y===65?air:stone;
    };
    const self={position:{...position,y:problem==='wrong height'?63.35:position.y},onGround:true,health:20,
      sleeping:problem==='sleeping'};
    const client={world:{blockAt:read},state:self,inventory:{items:()=>[]},registry:{blocksByName:{}}};
    const o={self,dimension,entities:problem==='other player'?[{kind:'player',id:3,position:{x:1.5,y:64,z:.5}}]:[]};
    const step=createTerrainTraveller({client}).react(o,goal).action;
    if(problem!=='none'){assert.equal(step,null,problem);continue;}
    assert.equal(step?.skill,'navigate');
    assert.deepEqual([step.args.x,step.args.y,step.args.z],[1,64,0]);
    assert.ok(!step.args.bridge&&!step.args.excavate&&!step.args.sprintJump);
  }
});

test('a traveller maintains a sprint when a pursuer is already behind the planned route',()=>{
  const position={x:.5,y:64,z:.5},dimension='minecraft:overworld';
  const client={world:{blockAt:floor},state:{position,onGround:true,dimension},
    inventory:{items:()=>[]},registry:{blocksByName:{}}};
  const travel=createTerrainTraveller({client});
  const mob={name:'creeper',visible:false,position:{x:-8,y:64,z:1}};
  const run=(food=18)=>travel.react({dimension,self:{position,onGround:true,health:19,food},entities:[mob]},goal).action;
  const first=run();
  assert.equal(first.skill,'navigate');
  assert.ok(first.args.x>0);
  assert.equal(first.args.sprint,true);
  assert.equal(run(6).args.sprint,false);
  mob.position.y=40;
  assert.equal(run().args.sprint,false);
});

test('an overland traveller returns along a suspended path and removes only its own confirmed pillar',()=>{
  const cobble={...stone,name:'cobblestone'};
  const own=new Map(),dimension='minecraft:overworld';
  for(let y=64;y<100;y++)own.set(dimension+'/0,'+y+',0',{name:'cobblestone',baseY:y});
  const read=p=>p.y<64?stone:p.z===0&&(p.x===0&&p.y<100||p.x>0&&p.x<=18&&p.y===99)?cobble:air;
  const client={world:{blockAt:read},state:{onGround:true,dimension},pillarBlocks:own,
    inventory:{items:()=>[{name:'cobblestone',count:48}]},registry:{blocksByName:{cobblestone:cobble}}};
  const traveller=createTerrainTraveller({client});
  const observe=x=>{
    const position=client.state.position={x,y:100,z:.5};
    return traveller.react({dimension,self:{position,onGround:true,health:20,food:18},entities:[]},goal).action;
  };
  const step=observe(18.5);
  assert.equal(step?.skill,'navigate');
  assert.equal(step.args.x,0);
  assert.equal(step.args.y,100);
  assert.equal(step.args.maxDrop,1,'use the minimum drop accepted by the navigation executor');
  assert.equal(step.args.bridge,false);
  assert.equal(step.args.excavate,false);
  assert.deepEqual(observe(.5),{skill:'descendPillar',args:{count:8}});
  own.delete(dimension+'/0,99,0');
  assert.notEqual(observe(.5)?.skill,'descendPillar','missing placement evidence is not permission to remove the floor');
});

test('cross a fully observed river to a dry bank, with a way out after interruption',()=>{
  const water={name:'water',boundingBox:'empty',shapes:[],getProperties:()=>({level:0})};
  let obstruction=water;
  const river=p=>p.x<=0||p.x>=13?floor(p):p.y>63?air:p.x===6?obstruction:water;
  const position={x:.5,y:64,z:.5},client={state:{position,onGround:true},registry:{},inventory:{items:()=>[]},world:{blockAt:river}};
  const o={dimension:'minecraft:overworld',self:{position,onGround:true,health:20,food:18},entities:[]};
  const travel=createTerrainTraveller({client});
  const next=()=>travel.react(o,goal).action;
  const cross=next();
  assert.equal(cross?.skill,'swim');
  assert.deepEqual(cross.args,{surface:true,position:{x:13,y:64,z:0}});
  for(obstruction of [null,lava,{...water,name:'bubble_column'},{...water,getProperties:()=>({level:5})}]){
    assert.notEqual(next()?.skill,'swim');
  }
  obstruction=water;
  o.entities=[{name:'player',id:'23',position:{x:6,y:63,z:0}}];
  assert.notEqual(next()?.skill,'swim');
  o.entities=[];
  o.self.onGround=client.state.onGround=false;
  position.x=10.5;position.y=63.65;
  assert.equal(next()?.args.position.x,13);
  obstruction=lava;
  position.x=4.5;
  assert.equal(next()?.args.position.x,0,'an interrupted crossing can turn back');
});

test('a high bridge offers a descent only above a deep clear approach and a verified exit',()=>{
  const water={name:'water',boundingBox:'empty',shapes:[],getProperties:()=>({level:0})};
  let depth=10,width=24,obstacle=null;
  const river=p=>p.x<=0&&p.y<81?stone:obstacle&&p.x===5&&p.y===obstacle.y&&p.z===1?obstacle.block:
    p.y>=64?air:p.x>width||p.y<64-depth?stone:water;
  const position={x:.5,y:81,z:.5},client={state:{position,onGround:true,velocity:{x:0,y:0,z:0}},
    registry:{},inventory:{items:()=>[]},world:{blockAt:river}};
  const o={dimension:'minecraft:overworld',self:{position,onGround:true,health:20,food:18},entities:[]};
  const next=()=>createTerrainTraveller({client}).react(o,goal).action;
  assert.deepEqual(next(),{skill:'swim',args:{surface:true,dive:true,position:{x:25,y:64,z:0}}});
  for(obstacle of [{y:61,block:stone},{y:62,block:null},{y:69,block:stone},{y:63,block:lava}]){
    assert.notEqual(next()?.skill,'swim');
  }
  obstacle=null;
  depth=3;
  assert.notEqual(next()?.skill,'swim');
  depth=10;width=6;
  assert.notEqual(next()?.skill,'swim');
  width=24;
  client.state.velocity.z=.2;
  assert.notEqual(next()?.skill,'swim');
  client.state.velocity.z=0;
  client.selfMetadata={air_supply:100};
  assert.notEqual(next()?.skill,'swim');
  client.selfMetadata.air_supply=300;
  o.entities=[{kind:'player',id:'5',position:{x:6.5,y:60,z:.5}}];
  assert.notEqual(next()?.skill,'swim');
  o.entities=[{name:'drowned',hostile:true,visible:false,position:{x:3.5,y:61,z:.5}}];
  assert.notEqual(next()?.skill,'swim','an underwater pursuer below a bridge still matters');
  o.entities[0].position={x:16,y:59,z:.5};
  assert.notEqual(next()?.skill,'swim','check the far part of the route before stepping off');
  o.entities[0].position.y=15;
  assert.equal(next()?.skill,'swim','an underground mob cannot intercept a swimmer');
});

test('a long surface trip advances to a verified local waypoint without cutting a walkable detour',()=>{
  const route=decision(p=>p.x===4&&Math.abs(p.z)<3&&p.y<70?stone:floor(p),{canDig:()=>true});
  assert.equal(route.skill,'navigate');
  assert.ok(route.args.x>=10&&route.args.x<=24);
  assert.equal(route.args.excavate,false);
  assert.equal(route.args.bridge,false);
});
test('a descending passage first clears the upper part of the neighboring column, never the floor under the player',()=>{
  const terrain=p=>p.x===0&&p.z===0&&p.y>=64?air:stone;
  const advance=decision(terrain,{goal:{x:9,y:47,z:0},canDig:()=>true,vertical:true});
  assert.equal(advance.skill,'dig');
  assert.equal(advance.args.x,1);
  assert.equal(advance.args.y,65);
  assert.equal(advance.args.z,0);
  assert.equal(decision(terrain),null);
});
test('a buried diagonal descent shares horizontal progress with the stair instead of cutting two tunnels',()=>{
  const k=p=>[p.x,p.y,p.z].join('/');
  const holes=new Set(['0/64/0','0/65/0']);
  const read=p=>holes.has(k(p))?air:stone;
  const target={x:30,y:34,z:0};
  let p=start,edits=0;
  for(let i=0;i<190&&k(p)!==k(target);i++){
    const a=planTerrainAdvance({start:p,goal:target,getBlock:read,vertical:true,canDig:()=>true});
    assert.ok(a);
    const q=a.args;
    if(a.skill==='dig'){
      assert.ok(q.x!==p.x||q.z!==p.z||q.y>p.y);
      assert.equal(read(q),stone);
      edits++;holes.add(k(q));
    }else{
      assert.equal(a.skill,'navigate');
      assert.equal(read(q),air);
      assert.equal(read({...q,y:q.y-1}),stone);
      assert.equal(read({...q,y:q.y+1}),air);
      p={x:q.x,y:q.y,z:q.z};
    }
  }
  assert.equal(k(p),k(target));
  assert.ok(edits<=91,'thirty combined steps need only three cuts each, got '+edits);
});

test('a committed steep descent can open a dry two-block step and checks the lower cut again',()=>{
  const k=p=>[p.x,p.y,p.z].join('/');
  const holes=new Set(['0/64/0','0/65/0']);
  const read=p=>holes.has(k(p))?air:stone;
  const target={x:15,y:34,z:0};
  const advance=(p,more={})=>planTerrainAdvance({start:p,goal:target,getBlock:read,vertical:true,
    allowDeepStep:true,canDig:()=>true,...more});
  let p=start,edits=0;
  for(let i=0;i<155&&k(p)!==k(target);i++){
    const a=advance(p);
    assert.ok(a);
    const q=a.args;
    if(a.skill==='dig'){
      assert.ok(q.x!==p.x||q.z!==p.z||q.y>p.y);
      assert.ok(q.y>=p.y-2);
      if(q.y===p.y-2){
        assert.equal(read({...q,y:q.y+1}),air);
        for(const options of [
          {getBlock:b=>b.y===q.y&&b.z===q.z+1&&b.x===q.x?lava:read(b)},
          {getBlock:b=>k(b)===k({...q,y:q.y-1})?null:read(b)},
          {occupied:b=>k(b)===k(q)},
          {canDig:(b,v)=>k(v)!==k(q)},
          {allowDeepStep:false}
        ]){
          const alternative=advance(p,options);
          assert.notEqual(alternative?.skill==='dig'&&k(alternative.args),k(q));
        }
      }
      edits++;holes.add(k(q));
    }else{
      assert.equal(a.skill,'navigate');
      assert.ok(p.y-q.y<=2);
      assert.equal(read(q),air);
      assert.equal(read({...q,y:q.y-1}),stone);
      p={x:q.x,y:q.y,z:q.z};
    }
  }
  assert.equal(k(p),k(target));
  assert.ok(edits<=62,'fifteen two-level cuts should need about sixty edits, got '+edits);
});

test('a descent leaves an opened shelf intact if the next lower cell borders lava',()=>{
  const read=p=>p.y===63&&p.x===1&&p.z===1?lava:
    !p.z&&[0,1].includes(p.x)&&p.y>=64&&p.y<=65?air:stone;
  const step=decision(read,{goal:{x:30,y:34,z:0},vertical:true,canDig:()=>true});
  assert.notDeepEqual([step.skill,step.args.x,step.args.y,step.args.z],['dig',1,63,0]);
});
test('never opens a passage under a falling block or into a liquid or unknown side',()=>{
  const corridor=p=>p.x===0&&p.z===0&&p.y>=64?air:stone;
  for(const neighbor of [lava,undefined,{...stone,name:'gravel'}]){
    const terrain=p=>p.x===1&&p.z===0&&p.y===66?neighbor:corridor(p);
    const result=decision(terrain,{canDig:(_,p)=>p.x===1&&p.z===0});
    assert.equal(result,null);
  }
});
test('a route can plan an observed narrow crossing but cannot build into lava or missing data',()=>{
  for(const gap of [air,lava,undefined]){
    const terrain=p=>p.z!==0?null:p.x===1&&p.y<=63?gap:floor(p);
    const action=decision(terrain,{block:'minecraft:cobblestone',canPlace:()=>true});
    if(gap===air)assert.deepEqual(action,{skill:'place',args:{x:1,y:63,z:0,block:'minecraft:cobblestone'}});
    else assert.equal(action,null);
  }
});
test('an overlapping player removes a narrow walking option',()=>{
  const result=decision(p=>p.z===0?floor(p):null,{occupied:p=>p.x===1});
  assert.equal(result,null);
});
