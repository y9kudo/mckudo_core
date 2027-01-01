import test from 'node:test';
import assert from 'node:assert/strict';
import minecraftData from 'minecraft-data';
import {createLavaScout} from '../src/lava-scout.js';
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
    return typeof name==='object'?name:name?{...registry.blocksByName[name],position:p}:null;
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
test('harvest the visible underside of a ceiling vein instead of returning to the same landing',()=>{
  const p=point(0,12),ore={name:id('iron_ore'),position:p};
  const mine=(over='stone',protectedCell)=>{
    const cells=new Map([['0,10,0','air'],['0,11,0','air'],['0,12,0','iron_ore'],['0,13,0',over],
      ['-1,10,0','air'],['-1,11,0','air']]);
    const f=fixture({cells,base:()=> 'stone',protectedCell,targets:named({raw_iron:2})});
    return f.observe(position,{stone_pickaxe:1,raw_iron:1},[ore]);
  };
  const step=mine();
  assert.equal(step?.skill,'dig');
  assert.equal(step.args.block,id('iron_ore'));
  assert.equal(key(step.args),key(p));
  assert.notEqual(step.args.dropRequired,false);
  for(const hazard of ['gravel','lava','water'])assert.notEqual(mine(hazard)?.args?.block,id('iron_ore'));
  assert.notEqual(mine('stone',key(p))?.args?.block,id('iron_ore'));
});
test('a reachable drop one step below a mining tunnel needs only the overhead obstruction removed',()=>{
  const cells=new Map([['0,10,0','air'],['0,11,0','air'],['1,9,0','air'],['1,10,0','air'],
    ['1,11,0','diorite'],['1,12,0','andesite'],['-1,11,0','stone']]);
  const drop={item:id('cobblestone'),id:'2915',position:point(1.8,9,.4),count:1};
  const stock={stone_pickaxe:1,cobblestone:139};
  const mine=options=>fixture({cells,targets:{cobblestone:144},...options});
  const react=(f,extra)=>f.observe(position,stock,[],{drops:[drop],...extra});
  const opening=point(1,11);
  const unsafe=[
    [{protectedCell:key(opening)},{}],
    [{cells:new Map(cells).set('1,12,0','gravel')},{}],
    [{cells:new Map(cells).set('2,11,0','lava')},{}],
    [{cells:new Map(cells).set('1,8,0','air')},{}],
    [{},{entities:[{id:'3',kind:'player',position:point(1.5,9,.5)}]}],
    [{},{drops:[{...drop,item:id('dirt')}]}]
  ];
  for(const [options,extra]of unsafe){
    const step=react(mine(options),extra);
    assert.notEqual(step?.skill==='dig'&&key(step.args),key(opening));
  }
  const f=mine(),first=react(f);
  assert.equal(first.skill,'dig');
  assert.equal(key(first.args),key(opening));
  assert.equal(first.args.block,id('diorite'));
  assert.equal(first.args.dropRequired,false);
  f.reactor.recordResult({outcome:'success'},first);
  cells.set(key(opening),'air');
  const next=react(f);
  assert.equal(next.skill,'collect');
  assert.equal(next.args.entityId,drop.id);
  assert.equal(next.args.beforeCount,139);
  f.reactor.recordResult({outcome:'failure'},next);
  assert.notEqual(react(f)?.skill,'collect');
});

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

test('a flooded portal below the shaft cannot distract from dry obsidian above it',()=>{
  const cells=new Map([['0,10,0','air'],['0,11,0','air'],['1,25,0','obsidian'],['1,26,0','air'],
    ['-1,4,0','obsidian'],['-1,5,0','water']]);
  const {observe}=fixture({cells,base:()=> 'stone',targets:{'minecraft:obsidian':10}});
  const blocks=[point(-1,4),point(1,25)].map(position=>({name:id('obsidian'),position}));
  const step=observe(position,{diamond_pickaxe:1,stone_pickaxe:1},blocks);
  assert.equal(step.skill,'dig');
  assert.equal(step.args.block,id('stone'));
  assert.equal(step.args.y,12,'climb toward the harvestable deposit');
});

test('do not spend a diamond pick on an obsidian drop that would fall in lava',()=>{
  const cells=new Map([['0,10,0','air'],['0,11,0','air'],['1,10,0','obsidian'],['1,11,0','air'],['1,9,0','lava'],
    ['-2,10,0','obsidian'],['-1,10,0','air'],['-1,11,0','air']]);
  const {observe}=fixture({cells,base:()=> 'stone',targets:{'minecraft:obsidian':10}});
  const blocks=[point(1,10),point(-2,10)].map(position=>({name:id('obsidian'),position}));
  const step=observe(position,{diamond_pickaxe:1,stone_pickaxe:1},blocks);
  assert.equal(step.args.block,id('obsidian'));
  assert.equal(step.args.x,-2);
});

for(const [block,drop] of [['obsidian','obsidian'],['iron_ore','raw_iron'],['deepslate_diamond_ore','diamond']])
test('a trapped miner tunnels underneath the flooded margin of a dry buried '+block+' block',()=>{
  const cells=new Map([['0,10,0','air'],['0,11,0','air'],['6,12,0',block]]);
  // A pond crosses the whole direct route, including both side passages.
  // The lowest dry way past it must leave a continuous stone ceiling.
  const base=p=>p.y<4||Math.abs(p.z)>3||p.x< -3||p.x>8?'bedrock':
    p.y>=10&&p.x>=2&&p.x<=4?'water':'stone';
  const {observe,reactor}=fixture({cells,base,targets:{[id(drop)]:10}});
  const blocks=[{name:id(block),position:point(6,12)}];
  let here=position,minY=here.y,dug=false;
  const at=p=>cells.get(key(p))??base(p);
  for(let i=0;i<42;i++){
    const action=observe(here,{diamond_pickaxe:1,stone_pickaxe:2},blocks);
    assert.ok(action,'an observed dry route is available');
    const p=action.args;
    if(action.skill==='dig'){
      assert.equal(id(at(p)),p.block);
      assert.ok(!(p.x===here.x&&p.z===here.z&&p.y<here.y));
      for(const [x,y,z] of [[0,1,0],[0,0,1],[0,0,-1],[1,0,0],[-1,0,0]])
        assert.notEqual(at(point(p.x+x,p.y+y,p.z+z)),'water');
      if(at(p)===block){dug=true;break;}
      cells.set(key(p),'air');
    }else{
      assert.equal(action.skill,'navigate');
      assert.equal(at(p),'air');
      assert.equal(at({...p,y:p.y+1}),'air');
      assert.ok(['stone','bedrock'].includes(at({...p,y:p.y-1})));
      assert.ok(Math.abs(p.y-here.y)<=1);
      here=point(p.x,p.y,p.z);
      minY=Math.min(minY,p.y);
    }
    reactor.recordResult({outcome:'success'},action);
  }
  assert.equal(dug,true);
  assert.ok(minY<=7);
});

test('when all nearby obsidian is flooded or sealed, scout the surface instead of circling the same pocket',()=>{
  for(const sealed of [false,true]){
    const cells=new Map([['0,10,0','air'],['0,11,0','air'],['6,10,0','obsidian']]);
    const base=p=>p.x>=4&&p.x<=8&&Math.abs(p.z)<3&&p.y>=8&&p.y<=12?
      (sealed?'bedrock':'water'):'stone';
    const {observe}=fixture({cells,base,targets:{'minecraft:obsidian':10}});
    const blocks=[tree,{name:id('obsidian'),position:point(6,10)}];
    const step=observe(position,{diamond_pickaxe:1,stone_pickaxe:2},blocks);
    assert.equal(step?.skill,'dig');
    assert.equal(step.args.y,12);
    assert.equal(step.args.block,id('stone'));
  }
});

test('a miner on the surface walks toward a distant dry deposit before excavating',()=>{
  const p=point(0,74),ore=point(84,66);
  const blockAt=q=>({...registry.blocksByName[key(q)===key(ore)?'obsidian':q.y<74?'stone':'air'],position:q});
  const client={registry,world:{blockAt,minY:-64,height:384},inventory:{items:()=>[]},state:{position:p,onGround:true}};
  const reactor=createSurvivalReactor({client,catalog,targets:{'minecraft:obsidian':10}});
  const o={dimension:'minecraft:overworld',self:{position:{x:.5,y:74,z:.5},health:20,food:20,onGround:true},
    inventory:named({diamond_pickaxe:1,stone_pickaxe:1}),world:{sampledBlocks:[{name:id('obsidian'),position:ore}]}};
  const step=reactor.react(o).action;
  assert.equal(step.skill,'navigate');
  assert.equal(step.args.y,74);
  assert.ok(step.args.x>8&&step.args.x<=22);
  assert.equal(step.args.excavate,false);
});

test('a scout emerging from a shaft keeps its travel history under the lip of the exit',()=>{
  const cells=new Map(['100,67,100','100,68,100','101,66,100','101,67,100','101,68,100',
    '101,65,99','101,66,99','101,67,99','100,66,99'].map(k=>[k,'air']));
  const log=point(103,73,102);
  const at=q=>cells.get(key(q))??(key(q)===key(log)?'oak_log':q.y<66?'stone':q.y<(q.x<=100?69:70)?'dirt':'air');
  const client={registry,world:{blockAt:q=>({...registry.blocksByName[at(q)],position:q}),minY:-64,height:384},
    inventory:{items:()=>[]},state:{onGround:true}};
  const reactor=createSurvivalReactor({client,catalog,targets:{'minecraft:obsidian':10}});
  let here=point(101,66,100);
  for(let i=0;i<24&&here.y<69;i++){
    const position=client.state.position=point(here.x+.5,here.y,here.z+.5);
    const step=reactor.react({dimension:'minecraft:overworld',self:{position,health:20,food:20,onGround:true},
      inventory:named({diamond_pickaxe:1,stone_pickaxe:1}),world:{sampledBlocks:[{name:id('oak_log'),position:log}]}}).action;
    assert.ok(step);
    const q=step.args;
    if(step.skill==='dig'){assert.equal(id(at(q)),q.block);cells.set(key(q),'air');}
    else {assert.equal(step.skill,'navigate');assert.equal(at(q),'air');here=point(q.x,q.y,q.z);}
    reactor.recordResult({outcome:'success'},step);
  }
  assert.ok(here.y>=69,'leave the two-cell oscillation and reach the surface');
});

test('a scout reaching a waypoint in a valley starts a new leg without building back to the peak',()=>{
  const at=q=>q.y<(q.x<80?119:64)?'stone':'air';
  const client={registry,world:{minY:-64,height:384,blockAt:q=>({...registry.blocksByName[at(q)],position:q})},
    state:{onGround:true},inventory:{items:()=>[{name:'cobblestone',count:64}]}};
  const reactor=createSurvivalReactor({client,catalog,targets:{'minecraft:obsidian':10}});
  const observe=position=>{
    client.state.position=position;
    return reactor.react({dimension:'minecraft:overworld',self:{position,health:20,food:20,onGround:true},
      inventory:named({diamond_pickaxe:1,stone_pickaxe:1,cobblestone:64}),world:{sampledBlocks:[]}}).action;
  };
  assert.equal(observe(point(.5,119,.5))?.skill,'navigate');
  const step=observe(point(256.5,64,.5));
  assert.equal(step?.skill,'navigate');
  assert.ok(step.args.x>256);
});

test('on a treeless mountain the scout follows the local ground instead of cutting a level tunnel',()=>{
  const here=point(.5,92,.5);
  const at=p=>p.y>=99||p.x===0&&p.z===0&&[92,93].includes(p.y)?'air':'stone';
  const client={registry,world:{minY:-64,height:384,blockAt:p=>({...registry.blocksByName[at(p)],position:p})},
    state:{position:here,onGround:true},inventory:{items:()=>[]}};
  const reactor=createSurvivalReactor({client,catalog,targets:{'minecraft:obsidian':10}});
  const step=reactor.react({dimension:'minecraft:overworld',self:{position:here,health:20,food:20,onGround:true},
    inventory:named({diamond_pickaxe:1,stone_pickaxe:1}),world:{sampledBlocks:[]}}).action;
  assert.equal(step?.skill,'dig');
  assert.equal(key(step.args),'0,94,0');
});

test('a distant flooded ruin with a few buried dry blocks does not pull a scout back underground',()=>{
  const cells=new Map(),blocks=[];
  for(let i=0;i<8;i++){
    const position=point(3+i,13);
    cells.set(key(position),'obsidian');
    if(i<6)cells.set(key({...position,y:14}),'water');
    blocks.push({name:id('obsidian'),position});
  }
  const client={registry,world:{blockAt:q=>({...registry.blocksByName[cells.get(key(q))??(q.y<70?'stone':'air')],position:q}),
    minY:-64,height:384},inventory:{items:()=>[]},state:{onGround:true,position:point(.5,70,.5)}};
  const reactor=createSurvivalReactor({client,catalog,targets:{'minecraft:obsidian':10}});
  const step=reactor.react({dimension:'minecraft:overworld',self:{position:client.state.position,health:20,food:20,onGround:true},
    inventory:named({diamond_pickaxe:1,stone_pickaxe:1}),world:{sampledBlocks:blocks}}).action;
  assert.equal(step.skill,'navigate');
  assert.equal(step.args.y,70);
  assert.equal(step.args.excavate,false);
});

test('a buried basin can be reached by opening a permitted dry recess without removing the rim',async()=>{
  for(const issue of ['clear','denied','lava','gravel','unknown','waterlogged']){
    let t=1;
    const edits=new Set(),lava=point(1,20),start=point(-3.5,22,.5);
    const read=q=>{
      if(q.y===24&&q.x<0&&issue==='unknown')return null;
      const name=key(q)===key(lava)?'lava':q.y===24&&q.x<0&&['lava','gravel'].includes(issue)?issue:
        edits.has(key(q))||q.x===-4&&q.z===0&&[22,23].includes(q.y)||q.y>20&&q.x>=0?'air':'stone';
      return {...registry.blocksByName[name],getProperties:()=>({level:0,waterlogged:q.y===24&&issue==='waterlogged'})};
    };
    const client={registry,inventory:{items:()=>[]},state:{position:start,dimension:'minecraft:overworld',onGround:true,health:20},
      entities:new Map(),protection:{},
      world:{minY:-64,height:384,blockAt:read,findBlocks:async()=>({blocks:[{name:id('lava'),position:lava}]})}};
    client.protection.check=({operation,position})=>({allowed:issue!=='denied'||operation!=='dig'||position.y===20});
    const scout=createLavaScout({client,clock:()=>t});
    const o={dimension:'minecraft:overworld',self:client.state,inventory:named({water_bucket:1,diamond_pickaxe:1}),entities:[]};
    assert.equal(scout.react(o),null);
    await new Promise(resolve=>setImmediate(resolve));
    if(issue!=='clear'){assert.equal(scout.react(o),null,issue);continue;}
    let ready=false;
    for(let i=0;i<20;i++){
      const step=scout.react(o),a=step?.action,q=a?.args;
      assert.ok(a,'advance to a sheltered pouring position');
      if(a.skill==='coolLava'){
        assert.ok(read(q)?.name==='air'&&o.self.position.y===22);
        ready=true;break;
      }
      if(a.skill==='dig'){
        assert.ok(q.x<0&&q.y>=22&&q.y<=23);
        assert.equal(read(q).name,'stone');
        edits.add(key(q));
      }else{
        assert.equal(a.skill,'navigate');
        assert.equal(read(q).name,'air');
        assert.equal(read({...q,y:q.y-1}).name,'stone');
        client.state.position=point(q.x+.5,q.y,q.z+.5);
      }
      scout.recordResult({outcome:'success'},a);t+=900;
      await new Promise(resolve=>setImmediate(resolve));
    }
    assert.ok(ready&&edits.size>0);
  }
});

test('a loaded shallow underground basin earns a dry stair to its ledge before the surface search',async()=>{
  const pool=[],edits=new Map([['-2,21,0','stone']]);
  const from=point(-6.5,40,.5);
  for(let x=1;x<=3;x++)for(let z=-1;z<=1;z++){
    const q=point(x,20,z);
    edits.set(key(q),'lava');pool.push({name:id('lava'),position:q});
  }
  let t=1;
  const client={registry,state:{position:from,dimension:'minecraft:overworld',onGround:true,health:20},
    inventory:{items:()=>[]},entities:new Map(),world:{minY:-64,height:384,
      blockAt:q=>({...registry.blocksByName[edits.get(key(q))??(q.y>=40||q.x>=-2&&q.y>=21&&q.y<25?'air':'stone')],
        getProperties:()=>({level:0}),position:q}),
      findBlocks:async({names})=>({blocks:names.includes('lava')?pool:[]})}};
  const reactor=createSurvivalReactor({client,catalog,coolLava:true,targets:{'minecraft:obsidian':10},clock:()=>t});
  const o={dimension:'minecraft:overworld',self:client.state,inventory:named({diamond_pickaxe:1,stone_pickaxe:2,
    water_bucket:1,cobblestone:52}),entities:[],world:{sampledBlocks:[]}};
  reactor.react(o);
  await new Promise(resolve=>setImmediate(resolve));
  let pours=0;
  for(let i=0;i<110;i++){
    const a=reactor.react(o).action,q=a?.args;
    assert.ok(a,'progress toward the actual ledge');
    if(a.skill==='coolLava'){
      assert.equal(q.y,21);
      assert.ok(o.self.position.y>=22&&o.self.position.y<25);
      pours++;break;
    }
    if(a.skill==='navigate'){
      assert.equal(q.range,0);
      assert.ok(q.y>=o.self.position.y-2,'no impossible long descent in one step');
      assert.ok(q.y<=o.self.position.y,'do not return to the surface mid-stair');
      assert.equal(client.world.blockAt(q).name,'air');
      assert.equal(client.world.blockAt({...q,y:q.y-1}).name,'stone');
      client.state.position=point(q.x+.5,q.y,q.z+.5);
    }else{
      assert.equal(a.skill,'dig');
      assert.equal(client.world.blockAt(q).name,'stone');
      for(const [x,z] of [[1,0],[-1,0],[0,1],[0,-1]]){
        assert.notEqual(client.world.blockAt(point(q.x+x,q.y,q.z+z)).name,'lava');
      }
      edits.set(key(q),'air');
    }
    reactor.recordResult({outcome:'success'},a);t+=1100;
    await new Promise(resolve=>setImmediate(resolve));
  }
  assert.equal(pours,1);
});

test('cooling lava is opt-in and must be based on a live, protected, solid-backed basin',async()=>{
  const p=point(-1.5,65,.5),pour=point(0,64),pool=[],cells=new Map([['-2,64,0','stone']]);
  for(let x=1;x<=3;x++)for(let z=-1;z<=1;z++){
    const q=point(x,63,z);
    cells.set(key(q),'lava');pool.push({name:id('lava'),position:q});
  }
  let scans=0,forbidden=false;
  const client={registry,state:{position:p,dimension:'minecraft:overworld',onGround:true,health:20},
    inventory:{items:()=>[]},entities:new Map(),protection:{check:()=>({allowed:!forbidden})},
    world:{minY:-64,height:384,blockAt:q=>({...registry.blocksByName[cells.get(key(q))??(q.y<64?'stone':'air')],
      getProperties:()=>({level:0}),position:q}),findBlocks:async({names})=>{
        if(names.includes('lava'))scans++;
        return {blocks:names.includes('lava')?pool:[]};
      }}};
  const create=coolLava=>createSurvivalReactor({client,catalog,coolLava,targets:{'minecraft:obsidian':10}});
  assert.throws(()=>create('yes'),/coolLava/);
  const inventory=named({diamond_pickaxe:1,stone_pickaxe:1,water_bucket:1});
  const o={dimension:'minecraft:overworld',self:{position:p,health:20,food:20,onGround:true},inventory,
    entities:[],world:{sampledBlocks:[]}};
  const travel=create(false);
  assert.notEqual(travel.react(o).action?.skill,'coolLava');
  assert.equal(scans,0);
  const reactor=create(true);
  reactor.react(o);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(scans,1);
  const step=reactor.react(o).action;
  assert.equal(step?.skill,'coolLava');
  assert.deepEqual(step.args,pour);
  forbidden=true;
  assert.notEqual(reactor.react(o).action?.skill,'coolLava');
  forbidden=false;
  o.entities.push({name:'creeper',hostile:true,position:point(2,65,2)});
  assert.notEqual(reactor.react(o).action?.skill,'coolLava');
  o.entities=[];
  reactor.recordResult({outcome:'success'},step);
  assert.notEqual(reactor.react(o).action?.skill,'coolLava','do not pour repeatedly while the world settles');
  cells.set('1,63,0','obsidian');
  for(const q of pool)cells.set(key(q.position),'obsidian');
  o.world.sampledBlocks=pool.map(b=>({...b,name:id('obsidian')}));
  const next=reactor.react(o).action;
  assert.notEqual(next?.skill,'coolLava');
  assert.ok(next);
  assert.equal(reactor.snapshot().remaining[id('obsidian')],10,'forming a block is not collecting it');
});

test('after cooling, wait for the water to retreat and see the actual obsidian before the next broad scan',async()=>{
  const p=point(-1.5,65,.5),target=point(1,63),cells=new Map([['-2,64,0','stone'],[key(target),'lava']]);
  let t=1200;
  const client={registry,state:{position:p,dimension:'minecraft:overworld',onGround:true,health:20},
    inventory:{items:()=>[]},entities:new Map(),world:{minY:-64,height:384,
      blockAt:q=>({...registry.blocksByName[cells.get(key(q))??(q.y<64?'stone':'air')],
        getProperties:()=>({level:0}),position:q}),
      findBlocks:async()=>({blocks:[{name:id('lava'),position:target}]})}};
  const o={dimension:client.state.dimension,self:client.state,inventory:named({diamond_pickaxe:1,water_bucket:1}),
    entities:[],world:{sampledBlocks:[]}};
  const brain=createSurvivalReactor({client,catalog,coolLava:true,targets:{'minecraft:obsidian':10},clock:()=>t});
  brain.react(o);await new Promise(resolve=>setImmediate(resolve));
  const first=brain.react(o).action;
  assert.equal(first.skill,'coolLava');
  cells.set(key(target),'obsidian');cells.set('1,64,0','water');
  brain.recordResult({outcome:'success'},first);
  t+=250;
  assert.equal(brain.react(o).action?.skill,'wait');
  cells.delete('1,64,0');
  t+=400;
  // The block is just beyond reach from the raised ledge.
  const approach=brain.react(o).action;
  assert.equal(approach?.skill,'navigate');
  assert.equal(key(approach.args),'-1,64,0');
  assert.equal(approach.args.bridge,false);
  client.state.position=point(-.5,64,.5);t+=500;
  brain.recordResult({outcome:'success'},approach);
  const harvest=brain.react(o).action;
  assert.equal(harvest?.skill,'dig');
  assert.equal(key(harvest.args),key(target));
  assert.equal(harvest.args.block,id('obsidian'));
  assert.equal(brain.snapshot().remaining[id('obsidian')],10);
  cells.set(key(target),'air');t+=6000;
  assert.notEqual(brain.react(o).action?.args?.block,id('obsidian'));
});

test('prepare a bucket from nearby iron and collect visible water while scouting for obsidian',()=>{
  const position=point(.5,65,.5),table=point(0,65,-2);
  const cells=new Map([[key(table),'crafting_table'],['2,64,0','water']]);
  const client={registry,state:{position,dimension:'minecraft:overworld',onGround:true,health:20},
    world:{minY:-64,height:384,blockAt:q=>({...registry.blocksByName[cells.get(key(q))??(q.y<65?'stone':'air')],
      getProperties:()=>({level:0}),position:q})},inventory:{items:()=>[]}};
  const reactor=createSurvivalReactor({client,catalog,coolLava:true,targets:{'minecraft:obsidian':10}});
  const o={dimension:'minecraft:overworld',self:{position,health:20,food:20,onGround:true},
    inventory:named({diamond_pickaxe:1,stone_pickaxe:1,iron_ingot:3}),entities:[],
    world:{sampledBlocks:[{name:id('crafting_table'),position:table}]}};
  const craft=reactor.react(o).action;
  assert.equal(craft?.skill,'craft');
  assert.equal(craft.args.item,id('bucket'));
  delete o.inventory[id('iron_ingot')];
  o.inventory[id('bucket')]=1;
  reactor.recordResult({outcome:'success'},craft);
  const fill=reactor.react(o).action;
  assert.deepEqual(fill,{skill:'fillWaterBucket',args:point(2,64,0)});
  delete o.inventory[id('bucket')];
  o.inventory[id('water_bucket')]=1;
  reactor.recordResult({outcome:'success'},fill);
  assert.equal(reactor.react(o).action?.skill,'navigate');
});

test('a scout prepares a bucket from a local iron seam but skips a distant shaft',()=>{
  const position=point(.5,65,.5),cells=new Map();
  const client={registry,state:{position,dimension:'minecraft:overworld',onGround:true,health:20},
    world:{minY:-64,height:384,blockAt:q=>({...registry.blocksByName[cells.get(key(q))??(q.y<65?'stone':'air')],position:q})},
    inventory:{items:()=>[]}};
  const observe=x=>{
    const inventory=named({diamond_pickaxe:1,stone_pickaxe:1,crafting_table:1,furnace:1,birch_log:6});
    const ore=[0,1,2].map(z=>({name:id('iron_ore'),position:point(x,65,z)}));
    cells.clear();
    for(const q of ore)cells.set(key(q.position),'iron_ore');
    const reactor=createSurvivalReactor({client,catalog,coolLava:true,targets:{'minecraft:obsidian':10}});
    return reactor.react({dimension:'minecraft:overworld',self:{position,health:20,food:20,onGround:true},
      inventory,entities:[],world:{sampledBlocks:ore}}).action;
  };
  assert.equal(observe(3)?.args?.block,id('iron_ore'));
  assert.equal(observe(74)?.skill,'navigate');
});

test('the local bucket plan survives a descent through sea level before resuming the surface survey',()=>{
  const position=point(.5,59,.5),cells=new Map([['0,59,0','air'],['0,60,0','air'],
    ['0,61,0','air'],['0,60,1','air'],['0,61,1','air'],['15,65,0','oak_log']]);
  const ore=[0,1,2].map(z=>({name:id('iron_ore'),position:point(1,60,z)}));
  for(const q of ore)cells.set(key(q.position),'iron_ore');
  const client={registry,state:{position,dimension:'minecraft:overworld',onGround:true,health:20},
    world:{minY:-64,height:384,blockAt:q=>({...registry.blocksByName[cells.get(key(q))??(q.y<65?'stone':'air')],position:q})},
    inventory:{items:()=>[]}};
  const reactor=createSurvivalReactor({client,catalog,coolLava:true,targets:{'minecraft:obsidian':10}});
  const o={dimension:'minecraft:overworld',self:{position,health:20,food:20,onGround:true},
    inventory:named({diamond_pickaxe:1,iron_pickaxe:1}),entities:[],
    world:{sampledBlocks:[...ore,{name:id('oak_log'),position:point(15,65)}]}};
  assert.equal(reactor.react(o).action?.args?.block,id('iron_ore'));
});

test('crossing over an iron seam does not shrink the estimated yield or permit digging out a support',()=>{
  const position=point(.5,56,.5),cells=new Map([['0,56,0','air'],['0,57,0','air'],
    ['0,58,0','air'],['0,57,-1','air'],['0,58,-1','air'],['0,59,-1','air']]);
  const ore=[point(-1,54),point(0,54),point(0,55,1)].map(position=>({name:id('iron_ore'),position}));
  for(const q of ore)cells.set(key(q.position),'iron_ore');
  const client={registry,state:{position,dimension:'minecraft:overworld',onGround:true,health:20},
    world:{minY:-64,height:384,blockAt:q=>({...registry.blocksByName[cells.get(key(q))??(q.y<65?'stone':'air')],position:q})},
    inventory:{items:()=>[]}};
  const reactor=createSurvivalReactor({client,catalog,coolLava:true,targets:{'minecraft:obsidian':10}});
  const o={dimension:'minecraft:overworld',self:{position,health:20,food:20,onGround:true},
    inventory:named({diamond_pickaxe:1,iron_pickaxe:1,birch_log:4,crafting_table:1,furnace:1}),entities:[],
    world:{sampledBlocks:ore}};
  for(let step=0;step<16;step++){
    const a=reactor.react(o).action;
    if(a?.skill==='navigate'){
      assert.notEqual(key(a.args),'0,57,-1','do not leave the mine for lack of a third block');
      Object.assign(position,{x:a.args.x+.5,y:a.args.y,z:a.args.z+.5});
    }else{
      assert.equal(a?.skill,'dig');
      assert.ok(a.args.x!==Math.floor(position.x)||a.args.z!==Math.floor(position.z)||a.args.y>=position.y);
      if(a.args.block===id('iron_ore'))return;
      cells.set(key(a.args),'air');
    }
    reactor.recordResult({outcome:'success'},a);
  }
  assert.fail('expected to expose a harvestable iron block');
});

test('a bucket detour survives a shifting ore count and expires without verified progress',()=>{
  const position=point(.5,65,.5),cells=new Map();
  const ore=[point(2,65),point(2,65,1),point(11,65)].map(position=>({name:id('iron_ore'),position}));
  for(const q of ore)cells.set(key(q.position),'iron_ore');
  const client={registry,state:{position,dimension:'minecraft:overworld',onGround:true,health:20},
    world:{minY:-64,height:384,blockAt:q=>({...registry.blocksByName[cells.get(key(q))??(q.y<65?'stone':'air')],position:q})},
    inventory:{items:()=>[]}};
  let now=0;
  const reactor=createSurvivalReactor({client,catalog,coolLava:true,clock:()=>now,targets:{'minecraft:obsidian':10}});
  const o={dimension:'minecraft:overworld',self:{position,health:20,food:20,onGround:true},
    inventory:named({diamond_pickaxe:1,stone_pickaxe:1,crafting_table:1,furnace:1,birch_log:4}),entities:[],
    world:{sampledBlocks:ore}};
  assert.equal(reactor.react(o).action?.args?.block,id('iron_ore'));
  now=4000;
  position.x=-1.5;
  assert.equal(reactor.react(o).action?.args?.block,id('iron_ore'),'keep an active seam across the scan boundary');
  now=130000;
  position.x=.5;
  assert.notEqual(reactor.react(o).action?.args?.block,id('iron_ore'),'no new iron after a bounded effort');
  now=132000;
  assert.notEqual(reactor.react(o).action?.args?.block,id('iron_ore'),'do not immediately rearm a failed detour');
  now=320000;
  assert.equal(reactor.react(o).action?.args?.block,id('iron_ore'));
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
test('mine the upper dry face of a gravel stack without circling at the height of the buried base',()=>{
  const gravel=[10,11,12].map(y=>({name:id('gravel'),position:point(3,y)}));
  const cells=new Map([['0,10,0','air'],['0,11,0','air'],...gravel.map(b=>[key(b.position),'gravel'])]);
  const {observe,reactor}=fixture({cells,base:()=> 'stone',targets:{'minecraft:flint':1}});
  let p=position,done=false;
  for(let i=0;i<12;i++){
    const a=observe(p,{iron_pickaxe:1,stone_shovel:1},gravel);
    assert.ok(a);
    const q=a.args;
    if(a.skill==='navigate'){
      assert.equal(cells.get(key(q)),'air');
      assert.equal(cells.get(key({...q,y:q.y+1})),'air');
      assert.notEqual(cells.get(key({...q,y:q.y-1})),'air');
      p=point(q.x,q.y,q.z);
    }else{
      assert.equal(a.skill,'dig');
      assert.ok(q.x!==p.x||q.z!==p.z||q.y>p.y);
      assert.notEqual(cells.get(key({...q,y:q.y+1})),'gravel');
      if(q.block===id('gravel')){
        assert.equal(q.y,12);
        assert.notEqual(q.dropRequired,false);
        done=true;break;
      }
      cells.set(key(q),'air');
    }
    reactor.recordResult({outcome:'success'},a);
  }
  assert.ok(done);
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
test('before walking back to a distant furnace, a miner can open one safe face for the next batch',()=>{
  for(const issue of ['none','metal covered twice','near furnace','unknown','water','waterlogged','protected','unsafe target',
    'player','hostile','weak','enough','wrong ore','falling roof']){
    const wall=point(1,11),face={name:id('iron_ore'),position:point(issue==='metal covered twice'?3:2,11)};
    const stove={name:id('furnace'),position:point(issue==='near furnace'?-2:-15,10)};
    const cells=new Map([['0,10,0','air'],['0,11,0','air'],[key(face.position),'iron_ore'],[key(stove.position),'furnace']]);
    if(issue==='unknown')cells.set('1,11,1',null);
    if(issue==='water')cells.set('1,11,1','water');
    if(issue==='waterlogged')cells.set('1,11,1',{...registry.blocksByName.oak_stairs,getProperties:()=>({waterlogged:true})});
    if(issue==='falling roof')cells.set('1,12,0','gravel');
    if(issue==='unsafe target')cells.set('2,11,1','lava');
    if(issue==='wrong ore')cells.set(key(face.position),'gold_ore');
    const {observe,reactor}=fixture({base:()=> 'stone',cells,targets:{iron_ingot:6},protectedCell:issue==='protected'?key(wall):null});
    const stock={stone_pickaxe:1,raw_iron:issue==='enough'?6:2,coal:1};
    const extra=issue==='weak'?{self:{position:point(.5,10,.5),health:8,food:14,onGround:true}}:
      issue==='player'?{entities:[{id:8,kind:'player',position:point(1.5,10,.5)}]}:
      issue==='hostile'?{entities:[{id:6,hostile:true,position:point(5,10)}]}:{};
    const step=observe(position,stock,[face,stove],extra);
    if(issue!=='none'){
      assert.equal(step?.skill,issue==='near furnace'?'smelt':'ensureStation',issue);
      continue;
    }
    assert.equal(step?.skill,'dig');
    assert.equal(key(step.args),key(wall));
    assert.equal(step.args.dropRequired,false);
    cells.set(key(wall),'air');
    reactor.recordResult({outcome:'success'},step);
    assert.equal(observe(position,stock,[face,stove]).args.block,face.name);
    cells.set(key(face.position),'air');
    assert.equal(observe(position,{...stock,raw_iron:3},[stove]).skill,'ensureStation');
  }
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
test('reserve the lone iron pick while opening a tunnel to buried gravel with supplies at hand',()=>{
  const gravel={name:id('gravel'),position:point(5,12)};
  const cells=new Map([['0,10,0','air'],['0,11,0','air'],['5,12,0','gravel']]);
  const mine=()=>fixture({base:()=> 'stone',targets:{flint:1},cells});
  const next=mine().observe(position,kit,[table,gravel]);
  assert.equal(next.skill,'craft');
  assert.equal(next.args.item,id('stone_pickaxe'));
  assert.equal(mine().observe(position,{iron_pickaxe:1},[gravel,tree]).skill,'dig');
  assert.equal(mine().observe(position,{...kit,stone_pickaxe:1},[table,gravel]).skill,'dig');
  const exposed={name:id('gravel'),position:point(1,10)};
  cells.set('1,11,0','air');
  cells.set('1,10,0','gravel');
  assert.equal(mine().observe(position,kit,[table,exposed]).args.block,exposed.name);
});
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
