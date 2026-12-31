import test from 'node:test';
import assert from 'node:assert/strict';
import {planTerrainAdvance} from '../src/terrain-advance.js';

const air={name:'air',boundingBox:'empty',shapes:[]};
const stone={name:'stone',boundingBox:'block',diggable:true};
const lava={name:'lava',boundingBox:'empty',shapes:[]};
const floor=p=>p.y<64?stone:air;
const start={x:0,y:64,z:0},goal={x:55,y:64,z:0};
const decision=(getBlock,options={})=>planTerrainAdvance({start,goal,getBlock,...options});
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
