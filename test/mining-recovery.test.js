import test from 'node:test';
import assert from 'node:assert/strict';
import minecraftData from 'minecraft-data';
import {catalogFromMinecraftData,createSurvivalReactor,createActionEvidenceMemory} from '../overmindmc.js';

const registry=minecraftData('1.21.1'),catalog=catalogFromMinecraftData(registry);
const id=n=>'minecraft:'+n, key=p=>[p.x,p.y,p.z].join(',');
const position={x:0,y:10,z:0};
const tree={name:id('oak_log'),position:{x:12,y:64,z:0}};
const table={name:id('crafting_table'),position:{x:2,y:10,z:1}};
const point=(x,y,z=0)=>({x,y,z});
const named=stock=>Object.fromEntries(Object.entries(stock).map(([k,v])=>[id(k),v]));
function fixture({cells=new Map(),base=()=> 'bedrock',targets={'#logs':1},items=[],protectedCell,clock=()=>0}={}) {
  const blockAt=p=>{
    const name=cells.has(key(p))?cells.get(key(p)):key(p)===key(tree.position)?'oak_log':base(p);
    return name?{...registry.blocksByName[name],position:p}:null;
  };
  const client={registry,world:{blockAt,minY:-64},inventory:{items:()=>items},
    protection:{check:({position:p})=>({allowed:key(p)!==protectedCell})}};
  const reactor=createSurvivalReactor({client,catalog,targets,clock,
    actionEvidence:createActionEvidenceMemory({worldId:'shaft',clock})});
  const observe=(p=position,stock={},blocks=[tree],extra={})=>reactor.react({
    self:{health:20,food:20,onGround:true,position:{...p,x:p.x+.5,z:p.z+.5}},
    inventory:named(stock),dimension:'minecraft:overworld',world:{sampledBlocks:blocks},...extra
  }).action;
  return {observe,reactor,cells};
}
function bypass() {
  const cells=new Map([['0,10,0','air'],['0,11,0','air']]);
  for (const x of [1,2]) for (const y of [10,11,12]) cells.set(key(point(x,y)),'stone');
  return cells;
}

test('a miner with diamonds but no portable table climbs toward a known workbench before a distant mineshaft log',()=>{
  const bench={name:id('crafting_table'),position:point(3,37,0)};
  const log={name:id('oak_log'),position:point(49,-6,0)};
  const cells=new Map([['0,10,0','air'],['0,11,0','air'],[key(bench.position),'crafting_table'],[key(log.position),'oak_log'],['48,-6,0','air']]);
  const {observe}=fixture({base:()=> 'stone',cells,targets:{diamond_pickaxe:1}});
  const stock={diamond:6,stick:2,iron_pickaxe:1,birch_planks:3};
  const step=observe(position,stock,[bench,log]);
  assert.equal(step.skill,'dig');
  assert.equal(step.args.block,id('stone'));
  assert.equal(step.args.y,12);
  const ready=observe(position,{...stock,crafting_table:1},[bench,log]);
  assert.equal(ready.skill,'ensureStation');
});

test('a miner looking for animals uses a real surface landmark instead of pursuing unseen mobs',()=>{
  const cells=new Map([['0,10,0','air'],['0,11,0','air']]);
  const {observe}=fixture({cells,base:()=> 'stone',targets:{'minecraft:feather':2}});
  const stock={stone_pickaxe:1},chicken={name:'chicken',id:'3',position:point(2,10)};
  const step=observe(position,stock,[tree],{entities:[{...chicken,visible:false}]});
  assert.equal(step.skill,'dig');
  assert.equal(step.args.block,id('stone'));
  assert.equal(step.args.y,12);
  const seen=observe(position,stock,[tree],{entities:[{...chicken,visible:true}]});
  assert.equal(seen.skill,'combat');
  assert.equal(seen.args.entityId,chicken.id);
});

test('distant poultry guide a walk without excavation, bridging or a blind attack',()=>{
  const get=entities=>fixture({base:p=>p.y<10?'stone':'air',targets:{'minecraft:feather':4}})
    .observe(position,{},[],{entities});
  const bird={name:'chicken',id:'8',position:point(56,10),visible:null};
  const action=get([bird]);
  assert.equal(action.skill,'navigate');
  assert.deepEqual([action.args.x,action.args.range,action.args.bridge,action.args.excavate],[56,3,false,false]);
  for(const flags of [{isBaby:true},{named:true},{kind:'player'}])assert.notEqual(get([{...bird,...flags}])?.args.x,56);
  assert.notEqual(get([bird,{name:'zombie',hostile:true,position:point(1,10)}])?.args.x,56);
});

test('a failed mob approach leaves the next safe visible target eligible',()=>{
  const {observe,reactor}=fixture({targets:{'minecraft:feather':1}});
  const chickens=[4,6].map(x=>({name:'chicken',id:String(x),position:point(x,10),visible:true}));
  const step=()=>observe(position,{},[],{entities:chickens});
  const first=step();
  assert.equal(first.args.x,4);
  reactor.recordResult({outcome:'failure',detail:'No path.'},first);
  assert.equal(step().args.x,6);
});

test('a distant surface obsidian deposit redirects the deep miner to a supported ascent',()=>{
  const cells=new Map([['0,10,0','air'],['0,11,0','air'],['1,65,0','obsidian'],['1,66,0','air']]);
  const {observe}=fixture({cells,base:()=> 'stone',targets:{'minecraft:obsidian':14}});
  const step=observe(position,{diamond_pickaxe:1,stone_pickaxe:1},[{name:id('obsidian'),position:point(1,65)}]);
  assert.equal(step.skill,'dig');
  assert.equal(step.args.block,id('stone'));
  assert.equal(step.args.y,12);
});

test('a low valley tree cannot lure a miner through a solid tunnel roof',()=>{
  const cells=new Map([['0,10,0','air'],['0,11,0','air'],['19,10,0','oak_log'],['18,10,0','air']]);
  const {observe}=fixture({cells,base:()=> 'stone'});
  const action=observe(position,{stone_pickaxe:1},[tree,{name:id('oak_log'),position:point(19,10)}]);
  assert.equal(action.skill,'dig');
  assert.equal(action.args.block,id('stone'));
  assert.equal(action.args.dropRequired,false);
  assert.ok(Math.hypot(action.args.x,action.args.z)<=1);
});

test('an arrow stockpile can use a small complete batch without collecting all feathers first',()=>{
  const {observe}=fixture({targets:{'minecraft:arrow':128}});
  const step=observe(position,{arrow:1,feather:4,flint:4,stick:4},[table]);
  assert.equal(step.skill,'craft');
  assert.equal(step.args.item,id('arrow'));
  assert.equal(step.args.count,16);
});

test('reusing gravel needs open supported terrain and respects the gravel reserve',()=>{
  const options={targets:{'minecraft:flint':1},base:p=>p.y<10?'stone':'air'};
  const {observe,cells}=fixture(options);
  const place=observe(position,{gravel:1},[]);
  assert.deepEqual(place,{skill:'place',args:{x:1,y:10,z:0,block:id('gravel')}});
  cells.set(key(point(1,10)),'gravel');
  assert.equal(observe(position,{},[{name:id('gravel'),position:point(1,10)}]).skill,'dig');
  const reserved=fixture({...options,targets:{'minecraft:flint':1,'minecraft:gravel':1}});
  assert.notEqual(reserved.observe(position,{gravel:1},[])?.skill,'place');
  const blocked=fixture({...options,protectedCell:key(point(1,10))});
  assert.equal(blocked.observe(position,{gravel:1},[]).args.z,1);
  const unknown=fixture({...options,base:p=>p.y<10?null:'air'});
  assert.notEqual(unknown.observe(position,{gravel:1},[])?.skill,'place');
});

test('a deep gravel deposit triggers a supported descent for flint',()=>{
  const cells=new Map([['0,10,0','air'],['0,11,0','air'],['3,2,0','gravel']]);
  const {observe}=fixture({cells,base:()=> 'stone',targets:{'minecraft:flint':1}});
  const step=observe(position,{stone_pickaxe:1},[{name:id('gravel'),position:point(3,2)}]);
  assert.equal(step.skill,'dig');
  assert.equal(step.args.block,id('stone'));
  assert.ok(step.args.y>=9);
  const buried=new Map([...cells,['2,10,0','gravel'],['4,2,0','air']]);
  const layered=fixture({cells:buried,base:()=> 'stone',targets:{'minecraft:flint':1}});
  const pick=layered.observe(position,{stone_pickaxe:1},[point(2,10),point(3,2)].map(position=>({name:id('gravel'),position})));
  assert.equal(pick.args.block,id('stone'));
  assert.ok(pick.args.y>=9);
});
test('continue the last four steps to buried gravel rather than tunneling to a far exposed gravel face',()=>{
  const cells=new Map([['0,10,0','air'],['0,11,0','air'],['2,6,0','gravel'],['15,28,0','gravel'],['15,29,0','air']]);
  const {observe}=fixture({cells,base:()=> 'stone',targets:{'minecraft:flint':1}});
  const next=observe(position,{iron_pickaxe:1},[point(2,6),point(15,28)].map(position=>({name:id('gravel'),position})));
  assert.equal(next.args.block,id('stone'));
  assert.equal(next.args.x,1);
});

test('a long walk to a furnace cannot consume the smelting action budget',()=>{
  const {observe}=fixture({targets:{'minecraft:iron_ingot':2}});
  const stock={raw_iron:2,coal:1},furnace={name:id('furnace'),position:point(23,10)};
  assert.equal(observe(position,stock,[furnace]).skill,'ensureStation');
  assert.equal(observe(point(21,10),stock,[furnace]).skill,'smelt');
});

test('a failed furnace approach followed by a missing workbench starts a new supply plan',()=>{
  const furnace={name:id('furnace'),position:point(20,10)};
  const cells=new Map([['0,10,0','air'],['0,11,0','air'],['20,10,0','furnace']]);
  const {observe,reactor}=fixture({cells,base:()=> 'stone',targets:{iron_ingot:1}});
  const stock={raw_iron:1,coal:1,cobblestone:9,iron_pickaxe:1};
  const first=observe(position,stock,[furnace,tree]);
  assert.equal(first.skill,'ensureStation');
  reactor.recordResult({outcome:'failure',failure:{code:'INSUFFICIENT_RESOURCES',evidence:{facts:{missingStation:id('crafting_table')}}}},first);
  const next=observe(position,stock,[furnace,tree]);
  assert.equal(next?.skill,'dig');
  assert.equal(next.args.y,12);
});

test('fuel gathering uses an observed tree above the mine before a remote log behind rock',()=>{
  const grove={name:id('birch_log'),position:point(14,67,1)};
  const timber={name:id('oak_log'),position:point(48,-6,0)};
  const cells=new Map([['0,10,0','air'],['0,11,0','air'],[key(grove.position),'birch_log'],[key(timber.position),'oak_log'],['47,-6,0','air']]);
  const {observe}=fixture({base:()=> 'stone',cells,targets:{gold_ingot:2}});
  const action=observe(position,{raw_gold:2,iron_pickaxe:1,furnace:1},[grove,timber]);
  assert.equal(action.skill,'dig');
  assert.equal(action.args.block,id('stone'));
  assert.ok(action.args.y>=11);
});
test('a miner gathers remaining exposed iron before leaving a vein for a second furnace batch',()=>{
  const face={name:id('iron_ore'),position:point(1,11)};
  const stove={name:id('furnace'),position:point(-1,10)};
  const cells=new Map([['0,10,0','air'],['0,11,0','air'],[key(face.position),'iron_ore'],[key(stove.position),'furnace']]);
  const {observe}=fixture({base:()=> 'stone',cells,targets:{iron_ingot:7}});
  const stock={iron_pickaxe:1,raw_iron:2,coal:1};
  assert.equal(observe(position,stock,[face,stove]).args.block,id('iron_ore'));
  cells.set(key(face.position),'air');
  const batch=observe(position,{...stock,raw_iron:3},[stove]);
  assert.equal(batch.skill,'smelt');
  assert.equal(batch.args.count,2);
});
test('an exposed coal face is usable as furnace fuel before a remote wood search',()=>{
  const cells=new Map([['0,10,0','air'],['0,11,0','air'],['1,11,0','coal_ore']]);
  const {observe}=fixture({cells,base:()=> 'stone',targets:{iron_ingot:1}});
  const action=observe(position,{stone_pickaxe:1,raw_iron:1,furnace:1},[tree,{name:id('coal_ore'),position:point(1,11)}]);
  assert.equal(action.skill,'dig');
  assert.equal(action.args.block,id('coal_ore'));
});

test('a protected ceiling leads to a two-cell side passage, then a confirmed climb',()=>{
  const cells=bypass();
  cells.set('0,12,0','stone');
  const {observe,reactor}=fixture({cells,protectedCell:'0,12,0'});
  let p=position;
  for (const expected of ['1,11,0','1,10,0','walk:1,10,0','1,12,0','2,12,0','2,11,0','walk:2,11,0']) {
    const action=observe(p);
    const q=action.args;
    if (expected.startsWith('walk:')) {
      assert.equal(action.skill,'navigate');
      assert.equal('walk:'+key(q),expected);
      assert.equal(q.bridge,false);
      assert.equal(q.maxDrop,1);
      p=point(q.x,q.y,q.z);
    } else {
      assert.equal(action.skill,'dig');
      assert.equal(key(q),expected);
      assert.equal(q.dropRequired,false);
      cells.set(expected,'air');
    }
    reactor.recordResult({outcome:'success'},action);
  }
  assert.equal(cells.get('0,12,0'),'stone');
  assert.equal(cells.get('2,10,0'),'stone');
});

test('a bypass needs safe support, clearable cells and an observed exit before its first dig',()=>{
  for (const [at,value] of [['1,9,0',null],['1,9,0','air'],['1,11,1','lava'],['1,12,0','gravel'],
    ['2,11,0','bedrock'],['1,11,0','crafting_table'],['2,12,0',null]]) {
    const cells=bypass();
    cells.set(at,value);
    assert.equal(fixture({cells}).observe(),null,at+' '+value);
  }
  assert.equal(fixture({cells:bypass(),protectedCell:'1,10,0'}).observe(),null);
  const player={kind:'player',id:7,position:{x:1.5,y:10,z:.5}};
  assert.equal(fixture({cells:bypass()}).observe(position,{},[tree],{entities:[player]}),null);
});

test('an already open step saves two digs even if a solid step is closer to the tree',()=>{
  const cells=bypass();
  cells.set('0,12,0','air');
  cells.set('0,11,1','air');
  cells.set('0,12,1','air');
  const {observe}=fixture({cells});
  const action=observe();
  assert.equal(action.skill,'navigate');
  assert.equal(key(action.args),'0,11,1');
});

test('dead ends return to the last actual landing at the same or a lower elevation without bouncing',()=>{
  for (const y of [10,11]) {
    const cells=new Map([['0,10,0','air'],['0,11,0','air'],['0,12,0','air'],
      [key(point(1,y)),'air'],[key(point(1,y+1)),'air']]);
    const {observe,reactor}=fixture({cells});
    observe();
    const back=observe(point(1,y));
    assert.equal(back.skill,'navigate');
    assert.equal(key(back.args),key(position));
    assert.equal(back.args.maxDrop,1);
    assert.equal(back.args.bridge,false);
    reactor.recordResult({outcome:'success'},back);
    assert.notEqual(key(observe()?.args??{}),key(point(1,y)));
  }
});

test('backtracking skips newly flooded or unsupported landings and never crosses dimensions',()=>{
  const cells=new Map();
  for (const x of [0,1,2]) for(const y of [10,11]) cells.set(key(point(x,y)),'air');
  const {observe}=fixture({cells});
  observe();
  observe(point(1,10));
  cells.set('1,10,0','water');
  const recovery=observe(point(2,10));
  assert.equal(key(recovery.args),key(position));
  cells.set('0,9,0',null);
  assert.equal(observe(point(2,10)),null);
  cells.set('0,9,0','stone');
  assert.equal(observe(point(2,10),{},[tree],{dimension:'minecraft:the_nether'}),null);
});

const surface=p=>p.y<10?'stone':'air';
const kit={iron_pickaxe:1,cobblestone:3,stick:2};
test('a deep shaft starts with a spare, then the observed inventory releases the descent',()=>{
  const {observe,reactor}=fixture({base:surface,targets:{diamond:1}});
  const craft=observe(position,kit,[table]);
  assert.equal(craft.skill,'craft');
  assert.equal(craft.args.item,id('stone_pickaxe'));
  assert.equal(craft.args.count,1);
  reactor.recordResult({outcome:'success'},craft);
  assert.equal(observe(position,kit,[table]),null);
  const dig=observe(position,{iron_pickaxe:1,stone_pickaxe:1},[table]);
  assert.equal(dig.skill,'dig');
  assert.equal(dig.args.y,9);
  assert.equal(dig.args.preservePickaxeTier,2);
});
test('a worn stone pick is replaced and two sound iron picks do not trigger preparation',()=>{
  const type=registry.itemsByName.stone_pickaxe;
  const items=[{name:type.name,type:type.id,count:1,raw:{components:[{type:'damage',data:type.maxDurability-5}]}}];
  const {observe}=fixture({base:surface,targets:{diamond:1},items});
  const next=observe(position,{...kit,stone_pickaxe:1},[table]);
  assert.equal(next.args.item,id('stone_pickaxe'));
  assert.equal(next.args.count,1);
  assert.equal(observe(position,{...kit,iron_pickaxe:2},[table]).skill,'dig');
});
test('a nearly exhausted last pick stops a new deep descent until a replacement is possible',()=>{
  const type=registry.itemsByName.iron_pickaxe;
  const items=[{name:type.name,type:type.id,count:1,raw:{components:[{type:'damage',data:type.maxDurability-5}]}}];
  const {observe,reactor}=fixture({base:surface,targets:{diamond:1},items});
  assert.equal(observe(position,{iron_pickaxe:1},[]),null);
  assert.match(reactor.snapshot().reason,/nearly broken/);
  const spare=observe(position,{...kit,iron_ingot:3},[table]);
  assert.equal(spare.args.item,id('iron_pickaxe'));
  assert.equal(spare.args.count,1);
});
test('a descent to iron with one stone pick prepares exactly one more before opening the shaft',()=>{
  const top=point(0,64),bench={...table,position:point(2,64,1)};
  const {observe}=fixture({base:p=>p.y<64?'stone':'air',targets:{raw_iron:3}});
  const spare=observe(top,{stone_pickaxe:1,stick:2,cobblestone:3},[bench]);
  assert.equal(spare.skill,'craft');
  assert.equal(spare.args.item,id('stone_pickaxe'));
  assert.equal(spare.args.count,1);
  assert.equal(observe(top,{stone_pickaxe:2},[bench]).skill,'dig');
});
test('changed overhead during clearance redirects the next action without opening unsafe cells',()=>{
  const cells=bypass();
  cells.set('0,12,0','air');
  const {observe}=fixture({cells});
  const first=observe();
  assert.equal(key(first.args),'1,12,0');
  cells.set('1,12,0','air');
  cells.set('1,11,1','lava');
  cells.set('-1,12,0','stone');
  cells.set('-1,11,0','stone');
  assert.equal(key(observe().args),'-1,12,0');
});
test('a softer passage wins over a harder one with the same number of blocks',()=>{
  const cells=bypass();
  cells.set('0,12,0','air');
  cells.set('1,12,0','deepslate');
  for (const y of [11,12]) cells.set(key(point(0,y,1)),'dirt');
  const {observe}=fixture({cells});
  const dig=observe();
  assert.equal(dig.args.block,id('dirt'));
  assert.equal(dig.args.dropRequired,false);
});
test('spare preparation can use carried sticks, wood and a portable table in stages',()=>{
  const {observe}=fixture({base:surface,targets:{diamond:1}});
  const first=observe(position,{...kit,stick:0,oak_log:2},[]);
  assert.equal(first.args.item,id('oak_planks'));
  const sticks=observe(position,{...kit,stick:0,oak_planks:8},[]);
  assert.equal(sticks.args.item,id('stick'));
  const bench=observe(position,{...kit,oak_planks:6},[]);
  assert.equal(bench.args.item,table.name);
  const setup=observe(position,{...kit,crafting_table:1},[]);
  assert.equal(setup.skill,'ensureStation');
  assert.equal(observe(position,kit,[table]).args.item,id('stone_pickaxe'));
});
test('a visible ore face and a shallow vein bypass spare preparation',()=>{
  for (const x of [1,10]) {
    const ore={name:id('diamond_ore'),position:point(x,10)};
    const {observe}=fixture({base:surface,targets:{diamond:1},cells:new Map([[key(ore.position),'diamond_ore']])});
    assert.equal(observe(position,kit,[table,ore]).args.block,ore.name);
  }
});

test('two persistent craft failures stop even after cooldown until a relevant input changes',()=>{
  let now=0;
  const {observe,reactor}=fixture({base:surface,targets:{crafting_table:1},clock:()=>now});
  const attempt=stock=>observe(position,{oak_planks:4,...stock},[]);
  for(let i=0;i<2;i++){
    const action=attempt();
    assert.equal(action.skill,'craft');
    reactor.recordResult({outcome:'failure',failure:{code:'EFFECT_UNCONFIRMED'}},action);
    now+=3000;
  }
  now+=600000;
  assert.equal(attempt({dirt:23}),null);
  assert.match(reactor.snapshot().reason,/No confirmed gain/);
  assert.equal(attempt({oak_planks:5}).skill,'craft');
});
test('cancelled and temporary crafting errors do not exhaust the no-progress budget',()=>{
  let now=0;
  const {observe,reactor}=fixture({base:surface,targets:{crafting_table:1},clock:()=>now});
  const attempt=()=>observe(position,{oak_planks:4},[]);
  reactor.recordResult({outcome:'cancelled'},attempt());
  for(let i=0;i<3;i++){
    reactor.recordResult({outcome:'failure',failure:{code:'OCCUPIED'}},attempt());
    now+=301;
  }
  assert.equal(attempt().skill,'craft');
});

test('spending ingredients without gaining the reported output does not start another batch',()=>{
  const {observe,reactor}=fixture({base:surface,targets:{crafting_table:1}});
  const craft=observe(position,{oak_planks:8},[]);
  reactor.recordResult({outcome:'success'},craft);
  assert.equal(observe(position,{oak_planks:4},[]),null);
  assert.equal(observe(position,{oak_planks:8},[]).skill,'craft');
});

test('a failed return skips the last landing until its approach changes',()=>{
  let now=0;
  const cells=new Map();
  for(const x of [0,1,2]) for(const y of [10,11]) cells.set(key(point(x,y)),'air');
  const {observe,reactor}=fixture({cells,clock:()=>now});
  observe();
  observe(point(1,10));
  const back=observe(point(2,10));
  assert.equal(back.args.x,1);
  reactor.recordResult({outcome:'failure',failure:{code:'NO_PATH'}},back);
  now=300000;
  assert.equal(observe(point(2,10)).args.x,0);
  cells.set('1,12,0','air');
  assert.equal(observe(point(2,10)).args.x,1);
});
