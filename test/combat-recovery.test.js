import test from 'node:test';
import assert from 'node:assert/strict';
import {createCore} from '../src/core.js';
import {createCombatReactor} from '../src/combat.js';

test('a failed ranged aim yields to approach instead of silencing defense for five seconds',()=>{
  let now=1000;const r=createCombatReactor({attackPlayers:true,clock:()=>now});
  const o={dimension:'minecraft:overworld',self:{position:{x:0,y:64,z:0},health:20},inventory:{'minecraft:bow':1,'minecraft:arrow':64},entities:[{id:'1',name:'player',kind:'player',username:'Enemy',visible:true,position:{x:10,y:64,z:0}}],combat:{attackers:[{entityId:'1',hits:2,lastHitAt:999}]}};
  const first=r.react(o);assert.equal(first.action.skill,'shoot');r.recordResult({outcome:'failure',detail:'No trajectory: obstacle.'},first.action);
  assert.equal(r.react(o).action.skill,'combat');now+=1501;assert.equal(r.react(o).action.skill,'shoot');
});

test('one unreachable combat target does not suppress defense against another attacker',async()=>{
  let id='1';const calls=[];
  const core=createCore({config:{schemaVersion:4,worldId:'pvp-recovery',name:'Alice',rules:[]},clock:()=>1000,
    reactors:[createCombatReactor()],adapter:{describe:()=>({protocolVersion:1,perceptionVersion:1,skills:['combat']}),
      observe:async()=>({dimension:'minecraft:overworld',self:{position:{x:0,y:64,z:0},health:20,food:20},entities:[{id,name:'zombie',kind:'mob',hostile:true,visible:true,position:{x:4,y:64,z:0}}],inventory:{}}),
      execute:async action=>{calls.push(action.args.entityId);if(action.args.entityId==='1')throw new Error('No reachable route');return {ok:true};}}
  });
  try{
    await core.tick();assert.equal(core.snapshot().lastResult.outcome,'failure');
    await core.tick();assert.deepEqual(calls,['1'],'same failed target backs off');
    id='2';await core.tick();assert.deepEqual(calls,['1','2']);assert.equal(core.snapshot().lastResult.outcome,'success');
  }finally{await core.stop();}
});

test('combat remembers a blocked nearest target, defends against another, and reconsiders a moved threat',()=>{
  let now=1000;const r=createCombatReactor({clock:()=>now});
  const mob=(id,x)=>({id,name:'zombie',kind:'mob',hostile:true,visible:true,position:{x,y:64,z:0}});
  const o={dimension:'minecraft:overworld',self:{position:{x:0,y:64,z:0},health:20},entities:[mob('1',4),mob('2',6)]};
  const first=r.react(o);assert.equal(first.action.args.entityId,'1');r.recordResult({outcome:'failure'},first.action);
  assert.equal(r.react(o).action.args.entityId,'2');
  o.entities[0].position.z=2;assert.equal(r.react(o).action.args.entityId,'1');
  r.recordResult({outcome:'failure'},r.react(o).action);now+=5001;assert.equal(r.react(o).action.args.entityId,'1');
});

test('a failed turn cannot hide a visible zombie already within striking distance',()=>{
  const r=createCombatReactor(),o={dimension:'minecraft:overworld',self:{position:{x:0,y:64,z:0},health:15},entities:[{id:'7',name:'zombie',hostile:true,visible:true,position:{x:2,y:64,z:0}}]};
  const first=r.react(o).action;r.recordResult({outcome:'failure',detail:"Target moved while aiming"},first);
  assert.equal(r.react(o).action.skill,'combat');assert.equal(r.react(o).action.args.entityId,'7');
});

test('attached combat policy does not inherit a second generic cooldown after a failed close attack',async()=>{
  const r=createCombatReactor(),calls=[];const core=createCore({config:{schemaVersion:4,name:'Recovery',worldId:'close-zombie',rules:[]},reactors:[r],adapter:{describe:()=>({protocolVersion:1,skills:['combat']}),observe:async()=>({dimension:'minecraft:overworld',self:{position:{x:0,y:64,z:0},health:15},entities:[{id:'7',name:'zombie',hostile:true,visible:true,position:{x:2,y:64,z:0}}]}),execute:async a=>{calls.push(a);if(calls.length===1)throw new Error("Target moved");return {ok:true};}}});
  const detach=r.attach(core);try{await core.tick();await core.tick();assert.equal(calls.length,2);assert.equal(core.snapshot().lastResult.outcome,'success');}finally{detach();await core.stop();}
});

test('fresh attributed hits and low health retain defense despite a previous route failure',()=>{
  let now=1000;const r=createCombatReactor({attackPlayers:true,clock:()=>now});
  const o={dimension:'minecraft:overworld',self:{position:{x:0,y:64,z:0},health:20},entities:[{id:'1',name:'player',kind:'player',username:'Enemy',position:{x:3,y:64,z:0}}],combat:{attackers:[{entityId:'1',hits:2,lastHitAt:999}]}};
  const first=r.react(o);r.recordResult({outcome:'failure'},first.action);assert.equal(r.react(o).action,null);
  now=1001;o.combat.attackers[0].lastHitAt=1001;assert.equal(r.react(o).action.args.entityId,'1');
  r.recordResult({outcome:'failure'},r.react(o).action);o.self.health=6;assert.equal(r.react(o).action.args.entityId,'1');
});
test('a crossfire triggers a covered withdrawal before an armoured explorer reaches critical health',()=>{
  const r=createCombatReactor({pathRetreat:true,clock:()=>5000});
  const mob=(id,x,z)=>({id,name:'pillager',kind:'mob',visible:true,hostile:true,position:{x,y:64,z}});
  const o={dimension:'minecraft:overworld',self:{health:17,food:16,onGround:true,position:{x:0,y:64,z:0}},
    inventory:{'minecraft:shield':1,'minecraft:iron_sword':1,'minecraft:bread':2},
    entities:[mob('14',9,0),mob('17',13,4)],
    combat:{attackers:[{entityId:'14',hits:1,lastHitAt:4500}]}};
  const shielded=r.react(o);
  assert.equal(shielded.action.skill,'evade');
  assert.equal(shielded.action.args.entityId,'14');
  assert.equal(shielded.action.args.seekCover,true);
  assert.ok(shielded.priority>900);
  const respond=patch=>createCombatReactor({pathRetreat:true,clock:()=>5000}).react({...o,...patch}).action;
  const [first,other]=o.entities;
  for(const change of [{visible:false},{kind:'player'},{name:'cow'},{id:'14'},{hostile:false}])
    assert.equal(respond({entities:[first,{...other,...change}]}).skill,'combat');
  assert.equal(respond({combat:{attackers:[]}}),null);
  assert.equal(respond({entities:[first,other,{...mob('19',1,0),name:'zombie'}]}).skill,'combat');
  const boom=respond({entities:[first,other,{...mob('19',3,0),name:'creeper'}]});
  assert.equal(boom.skill,'evade');assert.equal(boom.args.entityId,'19');
  const arrow={id:'23',name:'arrow',position:{x:4,y:65,z:0},velocity:{x:-1,y:0,z:0}};
  assert.equal(respond({entities:[first,other,arrow]}).skill,'guard');
  assert.equal(respond({self:{...o.self,health:11},entities:[first,other].map(v=>({...v,visible:false,visibilityReason:'blocked'}))}),null);
});
test('an unarmed survivor counters a pursuer that closes repeatedly after successful escapes',()=>{
  for(const name of ['spider','cave_spider','zombie','husk','creeper']){
    let now=1000;
    const r=createCombatReactor({clock:()=>now,pathRetreat:true});
    const e={id:'49',kind:'mob',name,visible:true,hostile:true,position:{x:2,y:64,z:0}};
    const o={dimension:'minecraft:overworld',self:{position:{x:0,y:64,z:0},health:16},inventory:{},entities:[e],
      combat:{attackers:[{entityId:e.id,hits:2,lastHitAt:950}]}};
    for(let i=0;i<2;i++){
      const first=r.react(o).action;
      assert.equal(first.skill,'evade');
      r.recordResult({outcome:'success'},first);now+=1000;
    }
    e.position.x=5;assert.equal(r.react(o).action.skill,'evade');
    e.position.x=2;
    const close=r.react(o).action;
    assert.equal(close.skill,name==='creeper'?'evade':'combat');
    if(close.skill==='combat'){
      assert.ok(close.args.maxDistance<=3);
      assert.equal(close.args.critical,false);
      assert.equal(close.args.allowPlayer,false);
    }
    now+=12000;
    assert.equal(r.react(o).action.skill,'evade');
  }
});
test('unarmed recovery avoids pursuing hostiles, including a distant attacker after failed retreat',()=>{
  const r=createCombatReactor({pathRetreat:true}),o={dimension:'minecraft:overworld',self:{position:{x:0,y:64,z:0},health:20},inventory:{},entities:[{id:'9',kind:'mob',name:'skeleton',hostile:true,visible:true,position:{x:6,y:64,z:0}}]};
  const decision=r.react(o);assert.equal(decision.action.skill,'evade');r.recordResult({outcome:'failure',detail:'No known safe route found.'},decision.action);
  assert.equal(r.react(o).action.skill,'evade');
  o.entities[0].position.x=2;assert.equal(r.react(o).action.skill,'combat');
  o.inventory['minecraft:iron_sword']=1;o.entities[0].position.x=6;assert.equal(r.react(o).action.skill,'combat');
});
