import test from 'node:test';
import assert from 'node:assert/strict';
import * as water from '../src/water.js';
import {runAction} from '../src/actions.js';

const at=(x,y,z=0)=>({x,y,z}),id=p=>[p.x,p.y,p.z].join('/');
const air={name:'air',shapes:[],boundingBox:'empty'},stone={name:'stone',shapes:[[0,0,0,1,1,1]],boundingBox:'block'};
const lava={...air,name:'lava',getProperties:()=>({level:0})},source={...lava,name:'water'};
const target=at(0,64);
function basin(){
  const blocks=new Map(),put=(p,b)=>blocks.set(id(p),b);
  const read=p=>blocks.has(id(p))?blocks.get(id(p)):p.y<64?stone:air;
  for(let x=1;x<=3;x++)for(let z=-1;z<=1;z++)put(at(x,63,z),lava);
  put(at(-2,64),stone);
  let held,denied;
  const counts={water_bucket:1,bucket:0},packets=[];
  const c={sequence:0,world:{blockAt:read},state:{position:at(-1.5,65,.5),dimension:'minecraft:overworld',health:20,onGround:true},
    entities:new Map(),inventory:{count:k=>counts[k]||0,held:()=>({name:held})},
    protection:{check:({position})=>({allowed:id(position)!==denied})},
    stopMovement(){},lookAt(){},async waitForLook(){},
    write(packet,args){
      packets.push(packet);
      if(packet!=='use_item')return;
      if(held==='water_bucket'){
        put(target,source);
        for(let x=1;x<=3;x++)for(let z=-1;z<=1;z++)put(at(x,63,z),{...stone,name:'obsidian'});
        counts.water_bucket--;counts.bucket++;held='bucket';
      }else{
        put(target,air);counts.water_bucket++;counts.bucket--;held='water_bucket';
      }
    },async waitFor(check){assert.ok(check());}};
  const select=async(c,item)=>{assert.ok(counts[item]);held=item;};
  return {put,c,read,packets,counts,select,deny:p=>{denied=id(p);}};
}

test('check the full possible spread of water and only count solid-backed source lava',()=>{
  const {c,put}=basin();
  put(at(2,62),lava);
  const site=water.coolingSite(c,target);
  assert.equal(site.harvestable.length,8);
  assert.equal(site.harvestable.some(q=>id(q)==='2/63/0'),false);
  assert.equal(site.sources.length,9);
  put(at(0,63),air);
  assert.equal(water.coolingSite(c,target),null);
});

test('the native cooling action refuses an empty bucket before interacting',async()=>{
  const {c,packets,counts}=basin();
  c.state.status='ready';
  counts.water_bucket=0;
  await assert.rejects(runAction(c,{skill:'coolLava',args:target},new AbortController().signal),/water bucket/);
  assert.equal(packets.length,0);
});

test('partial server conversion is measured and a held water bucket cannot be mistaken for proof',async()=>{
  for(const partial of [true,false]){
    const {c,select,counts,put}=basin();
    const write=c.write;
    c.write=(packet,args)=>{
      const placing=counts.water_bucket>0;
      write(packet,args);
      if(placing)for(let x=1;x<=3;x++)for(let z=-1;z<=1;z++)if(!partial||x>1)put(at(x,63,z),lava);
    };
    c.waitFor=async check=>{if(!check())throw new Error('No confirmation of event block for 2400 ms.');};
    const result=water.coolLava(c,target,new AbortController().signal,select);
    if(partial)assert.equal((await result).converted,3);
    else await assert.rejects(result,/not confirmed/);
    assert.equal(counts.water_bucket,1,'recollect even if no lava converted');
  }
});

test('a pour cannot overflow into unloaded, protected, occupied or built terrain',()=>{
  for(const block of [null,{...stone,name:'chest'},{...air,name:'redstone_wire'},{...air,name:'wheat'},source]){
    const {c,put}=basin();
    put(at(2,64,2),block);
    assert.equal(water.coolingSite(c,target),null);
  }
  const {c,put,deny}=basin();
  put(at(2,63,2),air);
  assert.equal(water.coolingSite(c,target),null,'water would fall into a shaft');
  put(at(2,63,2),stone);
  c.entities.set(1,{kind:'player',position:at(2,65,2)});
  assert.equal(water.coolingSite(c,target),null);
  c.entities.clear();
  deny(at(3,63));
  assert.equal(water.coolingSite(c,target),null);
});

test('cooling verifies an actual transformation and recovers its own water',async()=>{
  const {c,select,read,counts,packets}=basin();
  const r=await water.coolLava(c,target,new AbortController().signal,select);
  assert.equal(r.converted,9);
  assert.equal(r.recovered,true);
  assert.equal(read(target).name,'air');
  assert.equal(counts.water_bucket,1);
  assert.equal(packets.filter(p=>p==='use_item').length,2);
});

test('a bucket inventory update may arrive before the source removal packet',async()=>{
  for(const final of [air,{...source,getProperties:()=>({level:1})},null,source]){
    const {c,select,counts,put,read,packets}=basin(),write=c.write;
    let queued=false,confirmed=false;
    c.write=(packet,args)=>{
      const pickup=packet==='use_item'&&counts.bucket===1;
      write(packet,args);
      if(pickup){put(target,source);queued=true;}
    };
    c.waitFor=async(check,{event})=>{
      if(check())return;
      if(queued&&event==='block'){
        put(target,final);confirmed=true;
        if(check())return;
      }
      throw Error('Missing block confirmation');
    };
    const outcome=water.coolLava(c,target,AbortSignal.timeout(2000),select);
    if(final===null||final===source)await assert.rejects(outcome,/confirmation|confirmed/);
    else assert.equal((await outcome).converted,9);
    assert.equal(confirmed,true);
    assert.equal(read(target),final);
    assert.deepEqual(packets,['use_item','use_item']);
  }
});

test('never pour across a dimension change, beyond reach, or after an edit to the bank',async()=>{
  for(const change of [
    ({c})=>{c.state.dimension='minecraft:the_nether';},
    ({c})=>{c.state.position.x=-12;},
    ({put})=>put(target,stone),
    ({deny})=>deny(at(3,63,1))
  ]){
    const state=basin(),{c,packets,select}=state;
    c.waitForLook=async()=>change(state);
    await assert.rejects(water.coolLava(c,target,new AbortController().signal,select),/changed|safe|reach/);
    assert.equal(packets.length,0);
  }
});
