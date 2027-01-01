import test from 'node:test';
import assert from 'node:assert/strict';
import {createNeedsReactor} from '../src/needs.js';
import {EventEmitter} from 'node:events';

test('a stranded forager can cut a checked side step only after the herd approach has failed',()=>{
  const air={name:'air',boundingBox:'empty',shapes:[]},stone={name:'stone',boundingBox:'block',diggable:true};
  const read=p=>p.x===0&&p.z===0&&p.y>=60?air:stone;
  const client={state:{dimension:'minecraft:overworld'},world:{blockAt:read},protection:{structures:false,check:()=>({allowed:true})}};
  const r=createNeedsReactor({client,clock:()=>1500}),core=new EventEmitter(),detach=r.attach(core);
  const o={dimension:'minecraft:overworld',inventory:{},self:{health:5,food:17,onGround:true,position:{x:.5,y:60,z:.5}},
    entities:[{id:'10',name:'sheep',position:{x:50,y:61,z:0},visible:null}]};
  const direct=r.react(o).action;
  assert.equal(direct.skill,'navigate');
  core.emit('action:start',{id:r.id,action:direct});
  core.emit('action:finish',{rule:r.id,outcome:'failure',detail:'No route through observed terrain under the current rules.'});
  const move=r.react(o).action;
  assert.equal(move?.skill,'dig');assert.equal(move.args.x,1);assert.ok(move.args.y>=61);
  assert.equal(move.args.dropRequired,false);
  client.protection.structures=true;
  assert.equal(r.react(o).action,null);
  client.protection.structures=false;
  client.protection.check=()=>({allowed:false});
  assert.equal(r.react(o).action,null);
  client.protection.check=()=>({allowed:true});
  o.entities.push({kind:'player',position:{x:4,y:60,z:0}});
  assert.equal(r.react(o).action,null);
  o.entities.pop();
  o.entities.push({hostile:true,position:{x:4,y:60,z:0}});
  assert.equal(r.react(o).action,null);
  detach();
});

test('urgent hunger permits a conservative search for a distant herd without attacking it',()=>{
  const entity={name:'cow',id:'7',position:{x:55.8,y:66,z:3},visible:null,visibilityReason:'distance'};
  const o={dimension:'minecraft:overworld',self:{health:9,food:7,onGround:true,position:{x:0,y:65,z:0}},
    inventory:{},entities:[entity]};
  const r=createNeedsReactor();
  assert.deepEqual(r.react(o).action,{skill:'navigate',args:{x:55,y:66,z:3,range:3,
    bridge:false,excavate:false,sprintJump:false,maxDrop:2}});
  assert.equal(createNeedsReactor({allowHunting:false}).react(o).action,null);
  for(const facts of [{isBaby:true},{named:true},{kind:'player'},{position:{x:48,y:20,z:0}}])
    assert.equal(r.react({...o,entities:[{...entity,...facts}]}).action,null);
  assert.equal(r.react({...o,self:{...o.self,food:15}}).action,null);
  o.entities.push({hostile:true,position:{x:3,y:65,z:1}});
  assert.equal(r.react(o).action,null);
});

test('stranded survivors below the travel health threshold seek edible meat even at fifteen hunger',()=>{
  const r=createNeedsReactor(),p={x:0,y:64,z:0};
  const sheep={name:'sheep',id:'9',position:{x:45.5,y:70,z:1},visible:null,visibilityReason:'distance'};
  const o={dimension:'minecraft:overworld',self:{position:p,food:15,health:5.5,onGround:true},inventory:{},
    entities:[{name:'chicken',id:'7',position:{x:4,y:64,z:1},visible:true},sheep]};
  assert.equal(r.react(o).action?.args.x,45);
  o.drops=[{item:'minecraft:mutton',position:{x:30,y:64,z:0}}];
  assert.equal(r.react(o).action?.args.x,45,'distant drops cannot block foraging');
  o.drops[0].position.x=3;
  assert.equal(r.react(o).action,null,'yield to local pickup first');
  delete o.drops;
  sheep.position.x=20;
  sheep.visible=false;sheep.visibilityReason='blocked';
  assert.equal(r.react(o).action?.args.x,20);
  sheep.visible=true;
  assert.equal(r.react(o).action?.args.entityId,sheep.id);
  o.self.food=18;
  assert.equal(r.react(o).action,null);
});

test('injured agents eat at 17 hunger to enable regeneration while healthy agents keep that reserve',()=>{
  const r=createNeedsReactor(),o={self:{health:4,food:17},inventory:{'minecraft:bread':1}};
  assert.equal(r.react(o).action.skill,'eat');
  assert.equal(r.react({...o,self:{health:20,food:17}}).action,null);
});
test('an injured agent tops up for faster recovery when it has a prepared meal and a safe pause',()=>{
  const r=createNeedsReactor(),p={x:0,y:64,z:0};
  const o={dimension:'minecraft:overworld',self:{health:10,food:18,onGround:true,position:p},
    inventory:{'minecraft:bread':3,'minecraft:cooked_beef':2},entities:[]};
  assert.deepEqual(r.react(o).action,{skill:'eat',args:{item:'cooked_beef'}});
  assert.equal(r.react({...o,self:{...o.self,food:19}}).action.skill,'eat');
  for(const state of [{food:20},{health:17},{health:20},{health:0},{onGround:false}])
    assert.equal(r.react({...o,self:{...o.self,...state}}).action,null);
  for(const inventory of [{},{'minecraft:rotten_flesh':2},{'minecraft:beef':4},{'minecraft:bread':1}]){
    assert.equal(r.react({...o,inventory,entities:[{id:'7',name:'cow',position:p}]}).action,null);
  }
  assert.equal(r.react({...o,self:{...o.self,health:6},inventory:{'minecraft:bread':1}}).action.skill,'eat');
  const threat={hostile:true,name:'skeleton',position:{x:9,y:64,z:0}};
  assert.equal(r.react({...o,entities:[threat]}).action,null);
  assert.equal(r.react({...o,entities:[{...threat,visible:false,visibilityReason:'blocked'}]}).action.skill,'eat');
});

test('critical health permits a golden apple at full hunger and emergency flesh only without safer food',()=>{
  const r=createNeedsReactor();
  assert.equal(r.react({self:{health:3,food:20},inventory:{'minecraft:golden_apple':1}}).action.args.item,'golden_apple');
  assert.equal(r.react({self:{health:3,food:17},inventory:{'minecraft:rotten_flesh':1}}).action.args.item,'rotten_flesh');
  assert.equal(r.react({self:{health:3,food:17},inventory:{'minecraft:bread':1,'minecraft:rotten_flesh':1}}).action.args.item,'bread');
});

test('at partial health an End survivor can spend the last risky meal between perches',()=>{
  const r=createNeedsReactor(),p={x:14,y:64,z:2};
  const o={dimension:'minecraft:the_end',self:{health:14.7,food:16,position:p,onGround:true},
    inventory:{'minecraft:rotten_flesh':1},entities:[]};
  assert.deepEqual(r.react(o).action,{skill:'eat',args:{item:'rotten_flesh'}});
  assert.equal(r.react({...o,dimension:'minecraft:overworld'}).action,null);
  assert.equal(r.react({...o,self:{...o.self,health:16}}).action,null);
  assert.equal(r.react({...o,entities:[{name:'ender_dragon',position:p}]}).action,null);
  assert.equal(r.react({...o,inventory:{...o.inventory,'minecraft:bread':1}}).action.args.item,'bread');
});
test('survival in the End can spend raw chicken to unblock regeneration as a last resort',()=>{
  const r=createNeedsReactor(),p={x:2,y:62,z:14};
  const o={dimension:'minecraft:the_end',self:{health:13,food:17,onGround:true,position:p},
    inventory:{'minecraft:chicken':3},entities:[{name:'ender_dragon',position:{x:0,y:64,z:0},phase:5}]};
  assert.deepEqual(r.react(o).action,{skill:'eat',args:{item:'chicken'}});
  for(const change of [{onGround:false},{health:0},{food:18},{health:18}]){
    assert.equal(r.react({...o,self:{...o.self,...change}}).action,null);
  }
  assert.equal(r.react({...o,dimension:'minecraft:overworld'}).action,null);
  for(const e of [{name:'area_effect_cloud',position:p},{name:'ender_dragon',position:p},
      {name:'enderman',hostile:true,position:p}])
    assert.equal(r.react({...o,entities:[e]}).action,null);
  const withItems=items=>r.react({...o,inventory:{...o.inventory,...items}}).action;
  assert.equal(withItems({'minecraft:mutton':1}).args.item,'mutton');
  assert.equal(withItems({'minecraft:furnace':1,'minecraft:coal':1}).skill,'smelt');
  assert.equal(withItems({'minecraft:potato':1}).args.item,'potato');
});

test('food recovery harvests mature crops, preserves immature crops and crafts bread from wheat',()=>{
  const reactor=createNeedsReactor(),o={dimension:'minecraft:overworld',self:{health:8,food:14,position:{x:0,y:64,z:0}},inventory:{},world:{sampledBlocks:[{name:'minecraft:carrots',position:{x:3,y:64,z:0},properties:{age:6}}]}};
  assert.equal(reactor.react(o).action,null);
  o.world.sampledBlocks[0].properties.age=7;assert.equal(reactor.react(o).action.skill,'dig');
  o.inventory={'minecraft:wheat':3};assert.equal(reactor.react(o).action.args.item,'minecraft:bread');
  o.inventory={'minecraft:carrot':2};assert.equal(reactor.react(o).action.skill,'eat');
});

test('low-health food hunting targets an observed adult animal and rejects players, babies and blocked views',()=>{
  const r=createNeedsReactor(),o={self:{health:8,food:14,position:{x:0,y:64,z:0}},inventory:{},entities:[{id:'1',name:'cow',position:{x:15,y:64,z:0}}]};
  assert.equal(r.react(o).action.args.retreatHealth,0);
  for(const change of [{kind:'player'},{isBaby:true},{named:true},{visible:false}])assert.equal(r.react({...o,entities:[{...o.entities[0],...change}]}).action,null);
});
