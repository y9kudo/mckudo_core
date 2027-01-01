import test from 'node:test';
import assert from 'node:assert/strict';
import {createOMConnect,miningTime} from '../omconnect/index.js';
import {createDragonPolicy,createEndSafetyReactor} from '../overmindmc.js';
import {cloudEscape} from '../packages/omconnect/src/cloud-escape.js';
import {consumeNavigationRoute} from '../packages/omconnect/src/route-lease.js';
import {OMProtection} from '../packages/omconnect/src/protection.js';
import {createMiningSpoilReactor} from '../src/mining-spoil.js';
import {safeEndermanAngles,endermanGazeRisk} from '../packages/omconnect/src/enderman-gaze.js';
import {planEndLanding} from '../src/end-landing.js';
import {planIslandPearl} from '../packages/omconnect/src/fall-safety.js';
import {planCanopyExit} from '../src/canopy-exit.js';
import {chooseMiningTool} from '../packages/omconnect/src/equipment.js';
import {createNetherPortalBlueprint,planNetherPortal,fullExpeditionScenario,observedNetherPortalFrame,billOfMaterials,blockKey,validateScenario} from '../overmindmc.js';

const air={name:'air',shapes:[],boundingBox:'empty'},stone={name:'end_stone',shapes:[[0,0,0,1,1,1]],boundingBox:'block',hardness:3,diggable:true};
const dimension='minecraft:the_end';
test('tier-only material records use the validated pickaxe speed for obsidian and ore',()=>{
  const {registry:r}=createOMConnect(),tool=name=>({type:r.itemsByName[name].id});
  const obsidian=r.blocksByName.obsidian;
  assert.deepEqual(miningTime(r,obsidian,tool('diamond_pickaxe')),{milliseconds:9450,harvestable:true});
  assert.equal(miningTime(r,obsidian,tool('iron_pickaxe')).harvestable,false);
  assert.ok(miningTime(r,r.blocksByName.iron_ore,tool('stone_pickaxe')).milliseconds<1500);
});
test('finishing basic picks is opt-in and never spends the last use of upgraded or modified tools',()=>{
  const {registry:r}=createOMConnect();
  const pick=name=>({type:r.itemsByName[name].id,name,raw:{components:[{type:'damage',data:r.itemsByName[name].maxDurability-1}]}});
  const stone=pick('stone_pickaxe'),wood=pick('wooden_pickaxe'),diamond=pick('diamond_pickaxe');
  const choose=(items,enabled,block='stone')=>chooseMiningTool(r,r.blocksByName[block],items,{finishBasicPickaxes:enabled});
  assert.equal(choose([stone],false),null);
  assert.equal(choose([stone],true).item,stone);
  assert.equal(choose([wood],true).item,wood);
  assert.equal(choose([wood],true,'iron_ore'),null);
  assert.equal(choose([stone],true,'dirt').item,null);
  assert.equal(choose([diamond],true),null);
  stone.raw.components.push({type:'custom_name',data:'Saved'});
  assert.equal(choose([stone],true),null);
  assert.throws(()=>createOMConnect({finishBasicPickaxes:'yes'}),/boolean/);
});
const crystal={id:'9',name:'end_crystal',position:{x:-24.5,y:78,z:.5}};
function setup(){
  const c=createOMConnect(),p={x:.5,y:60,z:.5};
  Object.assign(c.state,{status:'ready',position:p,onGround:true,dimension,health:20,food:20});
  c.inventory.items=()=>[{name:'cobblestone',count:32,slot:36}];
  const o={dimension,self:{position:p,health:20},inventory:{'minecraft:cobblestone':32,'minecraft:bow':1,'minecraft:arrow':32},entities:[crystal]};
  return {c,o};
}

test('landing commits short spans only toward an observed island with enough blocks',()=>{
  const {c,o}=setup();
  const world=p=>p.y>59?air:p.x<=-12?stone:p.x===0?{...stone,name:'obsidian'}:air;
  c.world.blockAt=world;
  const step=planEndLanding(c,o);
  assert.equal(step.action.skill,'navigate');
  assert.deepEqual([step.action.args.x,step.action.args.bridge,step.action.args.range],[-4,true,0]);
  c.world.blockAt=p=>p.x===-6?null:world(p);
  assert.equal(planEndLanding(c,o),null);
  c.world.blockAt=world;
  c.inventory.items=()=>[{name:'cobblestone',count:5,slot:36}];
  assert.equal(planEndLanding(c,o),null);
  c.inventory.items=()=>[{name:'cobblestone',count:64,slot:36}];
  c.world.blockAt=q=>q.x===0&&q.y===59?{...stone,name:'bedrock'}:world(q);
  assert.equal(planEndLanding(c,o),null);
});

test('a suspended End overhang allows a checked bridge beneath it when there is no climb on the platform',()=>{
  const {c,o}=setup();
  const obsidian={...stone,name:'obsidian'};
  c.state.position=o.self.position={x:98.66,y:49,z:.5};
  o.entities=[{name:'ender_dragon',id:'7',position:{x:26,y:88,z:18},phase:0}];
  c.inventory.items=()=>[{name:'cobblestone',count:64,slot:36},{name:'stone_pickaxe',count:1,slot:37}];
  const read=p=>p.y===48&&p.x>=98&&p.x<=102&&Math.abs(p.z)<=2?obsidian:
    p.x<=85&&p.y<=51||p.y===52&&p.x>=94&&Math.abs(p.z)<4?stone:air;
  c.world.blockAt=read;
  const next=planEndLanding(c,o)?.action;
  assert.equal(next?.skill,'navigate');
  assert.deepEqual([next.args.x,next.args.y,next.args.z,next.args.bridge],[94,49,0,true]);
  c.world.blockAt=p=>p.x===92?null:read(p);
  assert.equal(planEndLanding(c,o),null);
  c.world.blockAt=p=>p.x===92&&p.y===50?{name:'lava'}:read(p);
  assert.equal(planEndLanding(c,o),null);
  c.world.blockAt=read;
  c.inventory.items=()=>[{name:'cobblestone',count:11,slot:36}];
  assert.equal(planEndLanding(c,o),null);
});

test('a tunnel switches to a supported climb before consuming the picks needed for the roof',()=>{
  const {c,o}=setup();
  c.state.position=o.self.position={x:78.5,y:50,z:.5};
  o.entities=[{...crystal,position:{x:.5,y:80,z:.5}}];
  const id=c.registry.itemsByName.stone_pickaxe.id;
  const tool=damage=>({name:'stone_pickaxe',type:id,count:1,slot:36,raw:{components:[{type:'damage',data:damage}]}});
  c.world.blockAt=p=>p.y>56||p.x>=78&&p.z===0&&[50,51].includes(p.y)?air:stone;
  c.inventory.items=()=>[tool(5)];
  assert.equal(planEndLanding(c,o).action.args.x,77);
  c.inventory.items=()=>[tool(110)];
  for(const worn of [true,false]){
    if(!worn)c.inventory.items=()=>[];
    const next=planEndLanding(c,o)?.action;
    assert.equal(next?.skill,'dig');
    assert.deepEqual([next.args.x,next.args.y,next.args.z,next.args.dropRequired],[78,52,0,false]);
  }
});

test('island pearls require a wide, confirmed landing area and a reserve',()=>{
  const {c,o}=setup();
  c.entities.set(9,crystal);
  c.world.blockAt=q=>q.y<=59&&Math.abs(q.x)<=1&&Math.abs(q.z)<=1?
    {...stone,name:'obsidian'}:q.y<=63&&q.x<-20?stone:air;
  const throwPlan=planIslandPearl(c.state,c.world.blockAt,c.entities.values());
  assert.ok(throwPlan?.landing.x<-22);
  o.inventory['minecraft:ender_pearl']=2;
  assert.equal(planEndLanding(c,o).action.args.island,true);
  o.inventory['minecraft:ender_pearl']=1;
  assert.notEqual(planEndLanding(c,o)?.action?.skill,'escapePearl');
  const world=c.world.blockAt;
  assert.equal(planIslandPearl(c.state,q=>q.x<-16?null:world(q),[crystal]),null);
  assert.equal(planIslandPearl({...c.state,health:10},world,[crystal]),null);
});

test('a compact Nether frame retains six empty cells and requires all ten obsidian edges',()=>{
  const definition=validateScenario(fullExpeditionScenario({compactPortal:true}));
  const stage=definition.steps.find(s=>s.id==='portal-materials');
  assert.equal(stage.targets['minecraft:obsidian'],10);
  assert.equal(definition.steps.find(s=>s.type==='netherPortal').compact,true);
  for(const axis of ['x','z']){
    const blueprint=createNetherPortalBlueprint({origin:{x:1,y:68,z:-2},axis,compact:true});
    const stock=billOfMaterials(blueprint);
    assert.equal(stock['minecraft:obsidian'],10);
    assert.equal(stock['minecraft:cobblestone'],4);
    const blocks=Object.fromEntries([...blueprint.cells,...blueprint.air].map(p=>[blockKey(p),p.block??'minecraft:air']));
    const args={blueprint,blocks,inventory:{'minecraft:flint_and_steel':1}};
    assert.equal(planNetherPortal(args).actions[0].args.compact,true);
    const check=()=>observedNetherPortalFrame({interior:blueprint.air[1],getBlock:q=>({name:blocks[blockKey(q)]})});
    assert.equal(check().compact,true);
    delete blocks[blockKey(blueprint.cells.find(p=>p.block==='minecraft:obsidian'))];
    assert.equal(planNetherPortal(args).status,'blocked');
    assert.equal(check(),null);
  }
});

test('a canopy descent needs known support and never digs under the miner',()=>{
  const leaf={...stone,name:'birch_leaves'},ground={...stone,name:'grass_block'};
  const attempt=(getBlock,canDig=()=>true)=>planCanopyExit({position:{x:0,y:66,z:0},
    getBlock,occupied:()=>false,blocked:()=>false,canDig});
  const trunk=q=>q.x===0&&q.z===0&&q.y<=65;
  const open=q=>trunk(q)?leaf:q.y===62?ground:air;
  const walk=attempt(open);
  assert.equal(walk.skill,'navigate');
  assert.equal(walk.args.y,63);
  assert.equal(attempt(q=>trunk(q)?leaf:q.y<65?null:air),null);
  const boxed=q=>trunk(q)||q.z===0&&q.x===1&&[65,64].includes(q.y)?leaf:air;
  const dig=attempt(boxed);
  assert.equal(dig.skill,'dig');
  assert.equal(dig.args.x,1);
  assert.equal(attempt(boxed,()=>false),null);
});

test('a miner boxed on a trunk clears the entire leafy edge above a verified landing before stepping off',()=>{
  const stem={...stone,name:'oak_log'},leaves={...stone,name:'oak_leaves'};
  const removed=new Set();
  let ground={...stone,name:'grass_block'};
  const getBlock=q=>{
    if(q.x===0&&q.z===0)return q.y<82?stem:air;
    if(q.x!==1||q.z!==0)return null;
    if(q.y===79)return ground;
    return (q.y===83||q.y===82)&&!removed.has(q.y)?leaves:air;
  };
  const step=(canDig=()=>true,occupied=()=>false)=>planCanopyExit({
    position:{x:.5,y:82,z:.5},getBlock,occupied,blocked:()=>false,canDig});
  assert.equal(step(q=>q.y!==82),null,'a protected lower leaf must block the entire plan');
  assert.equal(step(()=>true,q=>q.y===80),null,'landing occupied');
  ground={name:'lava'};
  assert.equal(step(),null);
  ground={...stone,name:'grass_block'};
  for(const y of [83,82]){
    const a=step();
    assert.equal(a?.skill,'dig');
    assert.deepEqual([a.args.x,a.args.y,a.args.z],[1,y,0]);
    removed.add(y);
  }
  const move=step();
  assert.equal(move.skill,'navigate');
  assert.equal(move.args.y,80);
  assert.equal(move.args.excavate,false);
});

test('terrain by a confirmed End causeway remains accessible, changed and foreign anchors remain protected',()=>{
  const protection=new OMProtection(),position={x:-1,y:60,z:0},support={x:0,y:59,z:0};
  const bridge={name:'cobblestone',stateId:4};
  let anchor=bridge;
  const check=(scope=dimension)=>protection.check({operation:'dig',dimension:scope,position,block:stone,
    getBlock:q=>q.x===0&&q.y===59&&q.z===0?anchor:air}).allowed;
  assert.equal(check(),false);
  protection.remember(dimension,support,bridge);
  assert.equal(check(),true);
  assert.equal(check('minecraft:overworld'),false);
  anchor={...bridge,stateId:5};
  assert.equal(check(),false);
});

test('a breath cloud interrupts routine actions and gives a leased route over supported ground',async()=>{
  const {c,o}=setup();
  c.world.blockAt=p=>p.x<0?null:p.y===59?stone:air;
  const cloud={id:'2',name:'area_effect_cloud',position:{x:.4,y:60,z:.5},metadata:{radius:3}};
  c.entities.set(2,cloud);
  const reactor=createEndSafetyReactor({client:c});
  assert.equal(reactor.preempt,true);
  assert.equal(reactor.react(o).action.skill,'evade');
  const escape=await cloudEscape(c,new AbortController().signal);
  assert.equal(escape.bridge,false);
  const route=consumeNavigationRoute(c,{x:0,y:60,z:0},escape);
  assert.equal(route.status,'planned');
  assert.ok(route.steps.every(s=>s.kind==='walk'&&s.position.x>=0));
  assert.ok(Math.hypot(escape.x,escape.z)>4.7);
  c.entities.clear();
  assert.equal(await cloudEscape(c),null);
});

test('the neutral gaze fallback checks every Enderman on each trial, including an iterator',()=>{
  const state={position:{x:0,y:64,z:0}},desired={yaw:0,pitch:0};
  const entities=[0,12,-12].map((pitch,id)=>({name:'enderman',id,position:{x:0,y:64+1.62-2.55-12*Math.tan(pitch*Math.PI/180),z:12}}));
  const result=safeEndermanAngles(state,desired,entities.values());
  assert.equal(endermanGazeRisk(state,result,entities),null);
});

test('a ground position through an open cage is preferred over climbing a second tower',()=>{
  const {c,o}=setup();
  c.world.blockAt=p=>{
    if(p.y<60)return stone;
    if(Math.abs(p.x+25)<=2&&Math.abs(p.z)<=2){
      if(p.y<78)return {...stone,name:'obsidian'};
      if(p.y<=81&&(Math.abs(p.x+25)===2||Math.abs(p.z)===2||p.y===81)&&!(p.x===-23&&p.z===0&&p.y<81))return {...stone,name:'iron_bars'};
    }
    return air;
  };
  const policy=createDragonPolicy({client:c}),result=policy.react(o);
  assert.ok(['navigate','shoot'].includes(result.action.skill));
  assert.equal(policy.snapshot().tower,null);
});

test('mining spoil decisions preserve reserves, named blocks and expedition targets',()=>{
  const c=createOMConnect(),world='minecraft:overworld';
  c.state.onGround=true;
  const inventory=c.inventory;
  for(let slot=9;slot<45;slot++){
    const name=slot<=12?'cobblestone':'diamond';
    inventory.slots[slot]={name,item:'minecraft:'+name,count:64,slot,raw:{components:[]}};
  }
  const o={dimension:world,self:{health:20}};
  const decide=targets=>createMiningSpoilReactor({client:c,targets}).react(o).action;
  assert.equal(decide({'minecraft:cobblestone':220}),null);
  assert.deepEqual(decide().args,{item:'minecraft:cobblestone',count:64,spoilSlot:9,keep:144});
  inventory.slots[9].count=21;
  assert.deepEqual(decide().args,{item:'minecraft:cobblestone',count:64,spoilSlot:10,keep:144});
  inventory.slots[9].count=64;
  o.self.health=8;
  assert.equal(decide().skill,'drop');
  o.entities=[{hostile:true,distance:7}];
  assert.equal(decide(),null);
  o.self.position={x:0,y:70,z:0};
  o.entities=[{hostile:true,position:{x:34,y:70,z:0}}];
  assert.equal(decide().skill,'drop');
  o.entities=[];
  c.state.onGround=false;
  assert.equal(decide(),null);
  c.state.onGround=true;
  inventory.slots[9].raw.components=[{type:'custom_name'}];
  assert.equal(decide(),null);
  assert.equal(decide({'minecraft:diamond':1}),null);
});

test('a sealed shelter cannot release a stack beyond immediate pickup range',()=>{
  const client=createOMConnect();
  client.state.onGround=true;
  const o={dimension:'minecraft:overworld',self:{health:20,position:{x:.5,y:60,z:.5}}};
  for(let slot=9;slot<43;slot++){
    const name=slot<13?'cobblestone':'diamond';
    client.inventory.slots[slot]={name,item:'minecraft:'+name,count:64,slot,raw:{components:[]}};
  }
  let now=0,open=false;
  client.world.blockAt=p=>p.y>=60&&p.y<62&&p.z===0&&(p.x===0||open&&p.x===1)?
    {name:'air',shapes:[],boundingBox:'empty'}:{name:'dirt',boundingBox:'block',shapes:[[0,0,0,1,1,1]]};
  const policy=createMiningSpoilReactor({client,clock:()=>now,survey:true});
  for(let i=0;i<5;i++){
    assert.equal(policy.react(o).action,null);
    now+=31000;
  }
  open=true;
  assert.equal(policy.react(o).action?.skill,'drop','sorting resumes without an extra cooldown');
});

test('recovered spoil in a narrow shaft does not monopolize the next sorting decisions',()=>{
  const client=createOMConnect();
  client.state.onGround=true;
  for(let slot=9;slot<45;slot++){
    const name=['dirt','dirt','granite'][slot-9]??'diamond';
    client.inventory.slots[slot]={name,item:'minecraft:'+name,count:slot===10?4:slot===11?1:64,slot,raw:{components:[]}};
  }
  let now=0;
  const o={dimension:'minecraft:overworld',self:{health:20,position:{x:1,y:60,z:3}}};
  const policy=createMiningSpoilReactor({client,clock:()=>now});
  assert.equal(policy.react(o).action.args.item,'minecraft:dirt');
  now+=3000;
  o.self.position.z--;
  assert.equal(policy.react(o).action.args.item,'minecraft:granite');
  now+=3000;
  assert.equal(policy.react(o).action,null);
  o.self.position.z+=7;
  assert.equal(policy.react(o).action.args.item,'minecraft:dirt');
  now+=31000;
  assert.equal(policy.react(o).action.args.item,'minecraft:dirt');
});

test('an active stair mine batches fresh stone instead of dropping each extra block',()=>{
  const client=createOMConnect();
  client.state.onGround=true;
  for(let slot=9;slot<43;slot++){
    const name=slot<=12?'cobblestone':'diamond';
    client.inventory.slots[slot]={name,item:'minecraft:'+name,count:slot===12?1:64,slot,raw:{components:[]}};
  }
  let now=0;
  const o={dimension:'minecraft:overworld',self:{health:20,position:{x:1,y:60,z:3}}};
  const policy=createMiningSpoilReactor({client,clock:()=>now});
  assert.equal(policy.react(o).action,null);
  client.inventory.slots[12].count=16;
  assert.equal(policy.react(o).action.args.count,64);
  now+=4000;
  client.inventory.slots[12].count=18;
  o.self.position.y++;
  assert.equal(policy.react(o).action,null,'pickup and two new blocks should not trigger a loop');
  client.inventory.slots[43]={...client.inventory.slots[42],slot:43};
  client.inventory.slots[12].count=3;
  assert.equal(policy.react(o).action.args.count,3,'leave room for a critical pickup');
});

test('a packed survey can replace spare earth or deepslate with a confirmed cobblestone reserve',()=>{
  const client=createOMConnect();
  client.state.onGround=true;
  for(let slot=9;slot<45;slot++){
    const name=slot<=11?'cobblestone':slot===12?'dirt':slot===13?'cobbled_deepslate':'diamond';
    client.inventory.slots[slot]={name,item:'minecraft:'+name,count:slot===11?16:64,slot,raw:{components:[]}};
  }
  const o={dimension:'minecraft:overworld',self:{health:20}};
  const decide=(survey=true,targets={})=>createMiningSpoilReactor({client,survey,targets}).react(o).action;
  assert.equal(decide(false),null);
  assert.deepEqual(decide().args,{item:'minecraft:dirt',count:64,keep:0,spoilSlot:12});
  assert.equal(decide(true,{'minecraft:dirt':2}).args.item,'minecraft:cobbled_deepslate');
  assert.equal(decide(true,{'minecraft:dirt':2,'minecraft:cobbled_deepslate':1}),null);
  client.inventory.slots[11].count=15;
  assert.equal(decide(),null);
  client.inventory.slots[11].count=16;
  client.inventory.slots[9].raw.components.push({type:'custom_name'});
  assert.equal(decide(),null);
  client.inventory.slots[9].raw.components=[];
  for(let i=34;i<37;i++)client.inventory.slots[i]=null;
  assert.equal(decide(),null);
});

test('survey sorting only sets down a whole stack of snowballs above the requested reserve',()=>{
  const client=createOMConnect();
  client.state.onGround=true;
  for(let slot=9;slot<45;slot++){
    const name=slot<13?'snowball':'diamond';
    client.inventory.slots[slot]={name,item:'minecraft:'+name,count:16,slot,raw:{components:[]}};
  }
  const o={dimension:'minecraft:overworld',self:{health:20}};
  const decide=(survey,amount=0)=>createMiningSpoilReactor({client,survey,targets:{'minecraft:snowball':amount}}).react(o).action;
  assert.equal(decide(false),null);
  assert.equal(decide(true,49),null);
  assert.deepEqual(decide(true).args,{item:'minecraft:snowball',count:16,spoilSlot:9,keep:48});
  client.inventory.slots[9]=null;
  assert.equal(decide(true),null);
});
