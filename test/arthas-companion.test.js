import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createPlayerCompanion } from '../overmindmc.js';
import { OMPlayers } from '../packages/omconnect/src/players.js';
import { OMProtection } from '../packages/omconnect/src/protection.js';

const owner = '810d1a01-a2b3-4c47-b3ce-e1ce3ba88da9';
const stranger = '810d1a01-a2b3-4c47-b3ce-e1ce3ba88daa';
const air = {name:'air', boundingBox:'empty', shapes:[]};
const stone = {name:'stone', boundingBox:'block', shapes:[[0,0,0,1,1,1]]};
const point = (x,y=64,z=.5)=>({x,y,z});

function party(options={}) {
  let now=0;
  const texts=[], inventory={'minecraft:bread':12,'minecraft:cobblestone':32}, floor=p=>p.y<64?stone:air;
  const c=Object.assign(new EventEmitter(),{
    client:Object.assign(new EventEmitter(),{chat:text=>texts.push(text)}),
    state:{entityId:1,status:'ready',onGround:true,dimension:'minecraft:overworld',position:point(.5),health:20,food:20},
    options:{username:'ArthasV1'}, entities:new Map(), protection:new OMProtection(),
    inventory:{snapshot:()=>({...inventory}),count:item=>inventory['minecraft:'+item]||0,
      items:()=>Object.entries(inventory).map(([id,count],i)=>({name:id.slice(10),count,slot:9+i,raw:{components:[]}}))},
    world:{blockAt:floor}
  });
  c.players=new OMPlayers(c);
  function add(uuid, username, x, id) {
    const player={id:String(id),uuid,kind:'player',name:'player',position:point(x)};
    c.entities.set(id,player);
    c.players.update({action:{add_player:true,update_listed:true,update_game_mode:true},
      data:[{uuid,player:{name:username},listed:1,gamemode:0}]});
    return player;
  }
  const partner=add(owner,'Alex',3,2);
  const mode=createPlayerCompanion({client:c,player:'Alex',clock:()=>now,random:()=>.37,...options});
  mode.attach();
  const tick=(ms=0,extra={})=>{
    now+=ms;
    return mode.reactor.react({self:{...c.state,freeInventorySlots:20},dimension:c.state.dimension,
      entities:[],world:{sampledBlocks:[]},inventory:{...inventory},drops:[],...extra});
  };
  const say=(plainMessage,sender=owner)=>c.client.emit('playerChat',{plainMessage,sender});
  return {c,inventory,texts,partner,mode,say,tick,add,floor};
}

test('co-op is opt-in, accepts addressed player chat only and pins the listed sender',()=>{
  const {mode,c,say,add,partner,tick,texts}=party();
  add(stranger,'Sam',8,3);
  const line='Arthas, follow me';
  say(line,stranger); say('follow me'); say('/say '+line); say('tell Arthas, follow me');
  c.client.emit('systemChat',{plainMessage:line,sender:owner});
  c.client.emit('playerChat',{sender:owner,unsignedContent:line});
  assert.equal(tick().action,null);
  assert.equal(mode.snapshot().mode,'solo');
  assert.equal(texts.length,0);
  say('ArthasV1, follow me!');
  assert.equal(mode.snapshot().mode,'follow');
  assert.equal(mode.snapshot().uuid,owner);
  c.players.remove({players:[owner]});
  c.entities.delete(Number(partner.id));
  add(stranger,'Alex',4,3);
  say('Arthas, solo',stranger);
  assert.equal(tick(5000).action.skill,'wait');
  assert.equal(mode.snapshot().mode,'follow');
  mode.attach();
  assert.equal(c.client.listenerCount('playerChat'),1);
  c.emit('end');
  assert.equal(c.client.listenerCount('playerChat'),0);
  assert.equal(c.listenerCount('collect'),0);
});
test('short, walk-only legs follow a moving player, then hold position or yield to solo',()=>{
  const {partner,mode,tick,say,c}=party();
  say('Arthas follow me');
  assert.equal(tick().action.skill,'wait');
  partner.position=point(25);
  const {action}=tick(150);
  assert.equal(action.skill,'navigate');
  assert.ok(action.args.x>0&&action.args.x<=8);
  assert.equal(action.args.bridge,false);
  assert.equal(action.args.excavate,false);
  assert.equal(action.args.maxDrop,1);
  partner.position=point(-10);
  assert.ok(tick(300).action.args.x<0);
  say('Arthas, stay here');
  assert.equal(tick().action.skill,'wait');
  say('Arthas resume');
  assert.equal(tick(200).action.skill,'navigate');
  c.entities.clear();
  assert.equal(tick(5000).action.skill,'wait');
  say('Arthas solo');
  assert.equal(mode.snapshot().mode,'solo');
  assert.equal(mode.snapshot().used,true);
  assert.equal(tick().action,null);
});
test('follow refuses unknown terrain and cannot cross a lava trench',()=>{
  const {c,partner,say,tick,floor}=party();
  partner.position=point(8);
  c.world.blockAt=p=>Math.floor(p.x)===1?null:floor(p);
  say('Arthas, follow me');
  assert.equal(tick().action.skill,'wait');
  c.world.blockAt=p=>Math.floor(p.x)===1&&p.y<64?{...stone,name:'lava'}:floor(p);
  assert.equal(tick(10000).action.skill,'wait');
});
test('requests respect reserves, face the right partner and never replay a partial drop',async()=>{
  const {mode,say,tick,inventory,partner}=party();
  say('Arthas follow me');
  say('Arthas, please give me 24 cobblestone');
  const {action}=tick(3000);
  assert.equal(action.skill,'drop');
  assert.equal(action.args.count,16);
  assert.equal(action.args.item,'minecraft:cobblestone');
  assert.equal(action.args.recipient,owner);
  assert.equal(action.args.keep,16);
  partner.position=point(7);
  await assert.rejects(async()=>mode.reactor.beforeAction({action}),/partner|handoff/i);
  partner.position=point(3);
  await mode.reactor.beforeAction({action});
  inventory['minecraft:cobblestone']-=2;
  await mode.reactor.afterAction({result:{outcome:'failure'}});
  assert.equal(tick(5000).action.skill,'wait');
  assert.equal(mode.snapshot().request,null);
  assert.equal(mode.snapshot().given['minecraft:cobblestone'],2);
});
test('a companion steps out of a shallow mining hole to line up a handoff',()=>{
  const {c,partner,say,tick,floor}=party();
  c.state.position=point(.5,63);
  partner.position=point(3.5);
  c.world.blockAt=p=>Math.floor(p.x)===0&&Math.floor(p.z)===0&&Math.floor(p.y)===63?air:floor(p);
  say('Arthas follow me');say('Arthas give me 2 bread');
  const move=tick(2000).action;
  assert.equal(move.skill,'navigate');
  assert.equal(move.args.y,64);
  assert.equal(move.args.bridge,false);
  c.state.position=point(move.args.x+.5,move.args.y,move.args.z+.5);
  assert.equal(tick(2000).action.skill,'drop');
});

test('no handoff into a crowd, through a wall, during danger, or after cancellation',()=>{
  const {c,mode,say,tick,add,floor}=party();
  say('Arthas, follow me'); say('Arthas, can I have 2 bread?');
  add(stranger,'Sam',2,3);
  assert.notEqual(tick().action.skill,'drop');
  c.entities.delete(3);
  c.world.blockAt=p=>Math.floor(p.x)===1?stone:floor(p);
  assert.notEqual(tick(1000).action.skill,'drop');
  c.world.blockAt=floor;
  assert.notEqual(tick(1000,{entities:[{hostile:true,position:point(1)}]}).action.skill,'drop');
  assert.equal(tick(2000).action.skill,'drop');
  say('Arthas, cancel');
  assert.equal(mode.snapshot().request,null);
  assert.equal(tick(100).action.skill,'wait');
});
test('a new gift may return a material immediately without retrieving an old outgoing drop',async()=>{
  const {c,mode,say,tick,inventory}=party();
  inventory['minecraft:dirt']=2;
  say('Arthas follow me');say('Arthas give me 2 dirt');
  const {action}=tick(3000);
  await mode.reactor.beforeAction({action});
  delete inventory['minecraft:dirt'];
  const old={id:'9',name:'item',item:{item:'minecraft:dirt',name:'dirt',count:2},position:point(2)};
  c.entities.set(9,old);
  await mode.reactor.afterAction({result:{outcome:'success'}});
  say('Arthas, I have dirt');
  const offered={...old,id:'10'};
  c.entities.set(10,offered);
  c.emit('drop',offered);
  const drops=[old,offered].map(e=>({id:e.id,...e.item,position:e.position}));
  assert.equal(tick(2000,{drops}).action.args.entityId,'10');
});

test('asking for help and taking a gift require observed items and inventory evidence',()=>{
  const {c,inventory,mode,say,tick,texts}=party();
  delete inventory['minecraft:bread'];
  say('Arthas, follow me'); tick();
  say('Arthas, what do you need?'); tick(3000);
  assert.match(texts.at(-1),/food|meal|bread|steak/i);
  say('Arthas, I have bread');
  const drop={id:'42',name:'item',item:{item:'minecraft:bread',name:'bread',count:3},position:point(2)};
  c.entities.set(42,drop);
  c.emit('drop',drop);
  const {action}=tick(3000,{drops:[{id:drop.id,...drop.item,position:drop.position}]});
  assert.equal(action.skill,'collect');
  assert.equal(action.args.entityId,'42');
  c.emit('collect',{own:false,id:'42',count:3});
  assert.deepEqual(mode.snapshot().received,{});
  c.emit('collect',{own:true,id:'42',count:3});
  tick(100);
  assert.deepEqual(mode.snapshot().received,{});
  inventory['minecraft:bread']=3; tick(3000);
  assert.equal(mode.snapshot().received['minecraft:bread'],3);
  assert.match(texts.at(-1),/bread/i);
  assert.equal(mode.snapshot().request,null);
});
test('resource gathering stays by the partner, honors protection and refuses floor blocks',()=>{
  const {mode,say,tick,c,floor}=party();
  const log={...stone,name:'oak_log'},leaves={...stone,name:'oak_leaves'};
  const pos=point(2,64,2);
  const sample={world:{sampledBlocks:[{name:'minecraft:oak_log',position:pos}]}};
  c.world.blockAt=p=>Math.floor(p.x)===2&&Math.floor(p.z)===2&&p.y>=64?p.y<=66?log:leaves:floor(p);
  say('Arthas follow me'); say('Arthas, gather 3 logs');
  assert.equal(tick(3000,sample).action.skill,'dig');
  const region={id:'home',dimension:c.state.dimension,min:pos,max:pos};
  c.protection.add(region);
  assert.notEqual(tick(3000,sample).action.skill,'dig');
  c.protection.remove('home');
  c.state.position=point(2.5,65,2.5);
  assert.notEqual(tick(3000,sample).action.skill,'dig');
  say('Arthas, solo');
  assert.equal(mode.snapshot().request,null);
});
test('the partner can help finish equipment, with completed gear excluded from the request',()=>{
  const goals={'minecraft:iron_leggings':1,'minecraft:iron_helmet':1};
  const {c,inventory,say,tick,mode,texts}=party({getTargets:()=>goals});
  inventory['minecraft:iron_ingot']=6;
  c.inventory.ownedCount=name=>name==='iron_helmet'?1:c.inventory.count(name);
  say('Arthas follow me');say('Arthas what do you need?');tick(2500);
  assert.match(texts.at(-1),/iron ingot/);
  say('Arthas give me 4 iron ingots');tick(2500);
  assert.equal(mode.snapshot().request,null);
  inventory['minecraft:iron_ingot']=10;
  say('Arthas give me 4 iron ingots');
  assert.equal(tick(2500).action.args.count,3);
});

test('a public status reply always contains health and food, coordinates stay private around other players',()=>{
  const {add,say,tick,texts,c}=party();
  c.state.health=17;c.state.food=13;
  for(let i=0;i<15;i++){
    say('Arthas status');tick(2400);
    assert.match(texts.at(-1),/17.*13/);
  }
  say('Arthas, where are you?');tick(2100);
  assert.match(texts.at(-1),/0 64 0/);
  add(stranger,'Sam',4,3);
  say('Arthas, where are you?');tick(2100);
  assert.doesNotMatch(texts.at(-1),/0 64 0/);
  assert.match(texts.at(-1),/chat|private|coordinates|location|position/i);
});

test('the player can donate equipment without ever requesting protected gear back',()=>{
  const {c,inventory,tick,say,mode,texts}=party({start:'follow'});
  say('Arthas, I have an iron pickaxe');
  const drop={id:'63',name:'item',item:{item:'minecraft:iron_pickaxe',name:'iron_pickaxe',count:1},position:point(2)};
  c.entities.set(63,drop);c.emit('drop',drop);
  const {action}=tick(2200,{drops:[{...drop.item,id:'63',position:drop.position}]});
  assert.equal(action.skill,'collect');
  inventory['minecraft:iron_pickaxe']=1;
  c.emit('collect',{own:true,id:'63',count:1});tick(2200);
  assert.equal(mode.snapshot().received['minecraft:iron_pickaxe'],1);
  assert.match(texts.at(-1),/pickaxe/);
  say('Arthas, give me an iron pickaxe');tick(2200);
  assert.equal(mode.snapshot().request,null);
});

test('the assistant asks for missing supplies once and acknowledges an unsolicited nearby meal',()=>{
  const {c,inventory,mode,tick,texts}=party({start:'follow'});
  delete inventory['minecraft:bread'];
  tick(31000);assert.equal(texts.length,1);
  for(let i=0;i<20;i++)tick(3000);
  assert.equal(texts.length,1);
  const drop={id:'31',name:'item',item:{item:'minecraft:bread',name:'bread',count:3},position:point(1.9)};
  c.entities.set(31,drop);c.emit('drop',drop);
  inventory['minecraft:bread']=3;
  c.emit('collect',{own:true,id:'31',count:3});tick(2100);
  assert.equal(mode.snapshot().received['minecraft:bread'],3);
  assert.match(texts.at(-1),/bread/i);
});

test('unobserved partners can ask for a nearby rendezvous, never an interdimensional or stale waypoint',()=>{
  const {c,mode,say,tick}=party();
  c.entities.delete(2);
  say('Arthas, come to 1000 64 0');
  assert.equal(mode.snapshot().mode,'solo');
  say('Arthas, come to 20 64 0');
  const action=tick(2000).action;
  assert.equal(action.skill,'navigate');assert.ok(action.args.x<=8);
  c.state.dimension='minecraft:the_nether';
  assert.equal(tick(2000).action.skill,'wait');
  assert.equal(mode.snapshot().meeting,null);
  say('Arthas, come to 20 64 0');
  assert.equal(tick(100000).action.skill,'wait');
});

test('inventory questions report real totals and do not schedule a transfer',()=>{
  const {c,inventory,mode,tick,texts,say}=party({start:'follow'});
  inventory['minecraft:cooked_beef']=3;
  say('How much food do you have, Arthas?');tick(2500);
  assert.match(texts.at(-1),/15 meals/);
  say('Arthas, how many torches are you carrying?');tick(2500);
  assert.match(texts.at(-1),/torch/);
  assert.equal(mode.snapshot().request,null);
  assert.equal(c.inventory.count('bread'),12);
});

test('an expired order cannot silently deliver a partial harvest when a distant partner returns',()=>{
  const {partner,say,tick,inventory,mode}=party({start:'follow'});
  inventory['minecraft:oak_log']=6;
  say('Arthas gather 5 logs');
  partner.position=point(12);tick(130000);
  assert.equal(mode.snapshot().request,null);
  partner.position=point(3);
  assert.notEqual(tick(2500).action.skill,'drop');
});

test('clock and distance replies use the current world and tracked avatar',()=>{
  const {c,tick,say,texts,partner}=party({start:'follow'});
  c.time={timeOfDay:6000};
  say('Arthas what time is it?');tick(2100);assert.match(texts.at(-1),/12:00/);
  c.time={timeOfDay:18000};
  say('Arthas, time');tick(2100);assert.match(texts.at(-1),/00:00/);
  partner.position=point(8.5);
  say('Arthas, how far away are you?');tick(2100);
  assert.match(texts.at(-1),/8 blocks/);
  c.entities.clear();
  say('Arthas, distance');tick(2100);
  assert.doesNotMatch(texts.at(-1),/8 blocks/);
});

test('a player stepping onto a targeted block cancels an in-progress harvest',async()=>{
  const {mode,say,tick,c,partner,floor}=party({start:'follow'});
  const pos=point(1,63,1);
  c.world.blockAt=p=>Math.floor(p.x)===1&&Math.floor(p.z)===1&&Math.floor(p.y)===63?{...stone,name:'dirt'}:floor(p);
  say('Arthas, gather 1 dirt');
  const {action}=tick(2400);
  assert.equal(action.skill,'dig');
  assert.equal(action.args.x,pos.x);
  await mode.reactor.beforeAction({action});
  c.pending={skill:'dig',abort:new AbortController()};
  c.emit('physics');
  assert.equal(c.pending.abort.signal.aborted,false);
  partner.position=point(1.5,64,1.5);
  c.emit('physics');
  assert.equal(c.pending.abort.signal.aborted,true);
  mode.detach();
  assert.equal(c.listenerCount('physics'),0);
});

test('chat has a bounded cadence, a quiet mode and no arbitrary echo',()=>{
  const {mode,say,tick,texts}=party({start:'follow'});
  for(let i=0;i<35;i++){say('Arthas, give me 1 /op Sam');tick(1);}
  assert.ok(texts.length<=1);
  assert.ok(texts.every(t=>!t.includes('/op')&&!t.includes('Sam')));
  say('Arthas quiet'); tick(5000);
  const n=texts.length;
  for(let i=0;i<12;i++)tick(60000);
  assert.equal(texts.length,n);
  say('Arthas, talk again'); tick(4000);
  assert.equal(mode.snapshot().quiet,false);
  assert.ok(texts.length>n);
});
