import {isAir,isFullBlock} from './navigation.js';
import {editDecision} from '../packages/omconnect/src/protection.js';
import {nearestBed} from './rest-policy.js';
const moves=[[1,0],[-1,0],[0,1],[0,-1]];
const rise=(p,n)=>({...p,y:p.y+n});
const sides=p=>moves.map(([dx,dz])=>({x:p.x+dx,y:p.y,z:p.z+dz}));
const equal=(p,q)=>p&&q&&p.x===q.x&&p.y===q.y&&p.z===q.z;
const idle={action:null,reason:'No exposed overnight stop is required.'};
const decision=(skill,args,reason)=>({priority:84,action:{skill,args},reason});
const materials=['dirt','cobblestone','cobbled_deepslate','andesite','granite','diorite','tuff'];
const wall=/^(?:stone|deepslate|granite|diorite|andesite|tuff|dirt)$/;
const meats=['beef','porkchop','mutton','salmon','chicken','rabbit','cod'];
function campBatch(o,time){
  if(time>22200||o.self.health<14||o.self.freeInventorySlots===0||o.entities?.some(e=>
    (e.kind==='player'||e.name==='player'||e.hostile&&e.visible!==false)&&(!e.position||
    Math.hypot(e.position.x-o.self.position.x,e.position.y-o.self.position.y,e.position.z-o.self.position.z)<18)))return null;
  const count=n=>o.inventory?.['minecraft:'+n]??0;
  const ready=meats.reduce((n,m)=>n+count('cooked_'+m),count('bread')+count('baked_potato')+count('golden_carrot')+count('apple'));
  const fuel=['coal','charcoal'].find(n=>count(n)>0);
  const input=meats.filter(n=>count(n)>0).sort((a,b)=>count(b)-count(a))[0];
  if(!input||!fuel||ready>=16)return null;
  return {item:'minecraft:cooked_'+input,input:'minecraft:'+input,fuel:'minecraft:'+fuel,
    count:Math.min(3,16-ready,count(input)),trackBatch:true};
}

/** Temporary overnight cover for an opt-in Overworld trek. Close the
 * walls before adding the roof. Re-evaluate every placement from blocks. */
export function createNightCamp({client,travelling=()=>true,clock=Date.now,cookAtCamp=false}){
  const read=p=>client.world.blockAt(p);
  let kitchenBlocked=false;
  let camp=null,cooldown=0,attempts=0,previous=null,sleepFailed=false;
  let pad=null,triedPad=false;
  const solid=p=>isFullBlock(read(p))&&read(p).getProperties?.().waterlogged!==true;
  const empty=p=>isAir(read(p))&&editDecision(client,'place',p).allowed;
  const room=p=>solid(rise(p,-1))&&isAir(read(p))&&isAir(read(rise(p,1)))&&
    sides(p).every(q=>[0,1].every(y=>solid(rise(q,y))||empty(rise(q,y)))&&
      (solid(q)||solid(rise(q,-1))||empty(rise(q,-1))));
  // A bridge may need a floor while a narrow stair needs a side alcove.
  // Keep the same footing and check both halves before each edit.
  const prepareSite=(p,o,inv,count,time)=>{
    const occupied=q=>(o.entities??[]).some(e=>e.position&&Math.abs(e.position.x-q.x-.5)<.85&&
      Math.abs(e.position.z-q.z-.5)<.85&&Math.abs(e.position.y-q.y)<2);
    const usable=cells=>cells.every(q=>empty(q)&&isAir(read(rise(q,1)))&&!occupied(q)&&
      (solid(rise(q,-1))||empty(rise(q,-1))));
    const missing=cells=>cells.map(q=>rise(q,-1)).filter(q=>!solid(q));
    const footprint=cells=>cells.flatMap(q=>[rise(q,1),q]);
    const enclosed=cells=>{
      if(time>=12541||!Object.entries(inv).some(([n,v])=>v>0&&n.endsWith('_pickaxe')))return false;
      const natural=q=>solid(q)&&wall.test(read(q).name);
      if(!cells.every(q=>!occupied(q)&&solid(rise(q,-1))&&natural(rise(q,2))&&
        editDecision(client,'place',q).allowed))return false;
      const inside=q=>[p,...cells].some(v=>v.x===q.x&&v.z===q.z);
      return footprint(cells).every(q=>(empty(q)||natural(q)&&read(q).diggable&&editDecision(client,'dig',q).allowed)&&
        sides(q).every(b=>inside(b)||natural(b)));
    };
    if(!solid(rise(p,-1))||(o.entities??[]).some(e=>e.hostile&&e.position&&
      Math.hypot(e.position.x-p.x,e.position.y-p.y,e.position.z-p.z)<10))return null;
    if(!pad){
      const choices=moves.map(([x,z])=>[1,2].map(i=>({x:p.x+i*x,y:p.y,z:p.z+i*z})));
      const cells=choices.filter(c=>usable(c)&&missing(c).length>0).sort((a,b)=>missing(a).length-missing(b).length)[0];
      const alcove=!cells&&choices.find(c=>enclosed(c)&&footprint(c).some(q=>!empty(q)));
      if(!cells&&!alcove)return null;
      pad={origin:p,cells:cells||alcove,excavate:!!alcove};
    }
    if(!equal(p,pad.origin))return null;
    if(pad.excavate){
      if(!enclosed(pad.cells))return null;
      const q=footprint(pad.cells).find(q=>!empty(q));
      if(q){
        if(equal(q,pad.confirmed))return null;
        pad.pending=q;
        return decision('dig',{...q,block:'minecraft:'+read(q).name,dropRequired:false,preservePickaxeTier:2},
          'Open a dry bed alcove without exposing the stair to a cave.');
      }
    }
    if(!usable(pad.cells))return null;
    const gaps=missing(pad.cells);
    if(!gaps.length)return decision('prepareBed',{localOnly:true},'Use the newly supported bed site.');
    if(count<14+gaps.length||equal(gaps[0],pad.confirmed))return null;
    const stock=materials.find(n=>inv['minecraft:'+n]>0);
    pad.pending=gaps[0];
    return decision('place',{...gaps[0],block:'minecraft:'+stock},'Support a bed beside the bridge before nightfall.');
  };
  return {id:'overmind:night-camp',apiVersion:1,attach(core){
    const finish=e=>{
      if(e.rule==='overmind:night-camp'&&e.skill==='smelt'&&e.outcome!=='success')kitchenBlocked=true;
      if(e.outcome==='failure'&&(e.rule==='overmind:night'||
         e.rule==='overmind:night-camp'&&e.skill==='prepareBed'))sleepFailed=true;
      if(!pad||e.rule!=='overmind:night-camp')return;
      if(['place','dig'].includes(e.skill)&&e.outcome==='success'){pad.confirmed=pad.pending;return;}
      if(e.skill==='prepareBed'&&e.outcome==='success')sleepFailed=false;
      triedPad=true;pad=null;
    };
    core.on('action:finish',finish);
    return ()=>core.off('action:finish',finish);
  },react(o){
    const time=o.time?.timeOfDay??client.time?.timeOfDay;
    const here=o.self?.position;
    if(o.dimension!=='minecraft:overworld'||!travelling()||!here||!Number.isFinite(time)||
      time<11600||time>23500||o.self.health<=0){camp=previous=pad=null;attempts=0;sleepFailed=triedPad=kitchenBlocked=false;return idle;}
    const inv=o.inventory??{};
    const bed=nearestBed(o);
    if(!camp&&!sleepFailed&&(bed||Object.entries(inv).some(([k,v])=>k.endsWith('_bed')&&v>0||k.endsWith('_wool')&&v>=3))){
      if(time>=12541)return idle;
      if(!bed&&o.self.onGround!==false){
        return decision('prepareBed',{localOnly:true},'Prepare a local bed before the first night mobs appear.');
      }
      return decision('wait',{durationMs:1200},'Wait for sleeping time beside the prepared bed.');
    }
    if(o.self.onGround===false||clock()<cooldown)return idle;
    const p={x:Math.floor(here.x),y:Math.floor(here.y+.001),z:Math.floor(here.z)};
    if(!equal(p,camp))camp=null;
    if(!camp){
      const count=materials.reduce((n,m)=>n+(inv['minecraft:'+m]??0),0);
      if(count<14)return idle;
      if(sleepFailed&&!triedPad&&!bed&&Object.entries(inv).some(([k,v])=>k.endsWith('_bed')&&v>0)&&
        Math.abs(here.x-p.x-.5)<=.18&&Math.abs(here.z-p.z-.5)<=.18){
        const next=prepareSite(p,o,inv,count,time);
        if(next)return next;
        triedPad=true;pad=null;
      }
      if(!room(p)||Math.abs(here.x-p.x-.5)>.18||Math.abs(here.z-p.z-.5)>.18){
        for(const q of sides(p)){
          if(room(q))return decision('navigate',{...q,range:0,bridge:false,excavate:false,sprint:false,sprintJump:false},'Move to a level overnight site.');
        }
        return idle;
      }
      camp=p;
    }
    const batch=cookAtCamp&&!kitchenBlocked&&campBatch(o,time);
    const oven=sides(p).find(q=>read(q)?.name==='furnace'&&client.protection?.owns?.(o.dimension,q,read(q)));
    const place=q=>{
      const stock=materials.find(n=>inv['minecraft:'+n]>0);
      if(!stock||!empty(q))return idle;
      if(equal(previous,q))attempts++;else attempts=0;
      if(attempts>4){cooldown=clock()+10000;camp=previous=null;attempts=0;return idle;}
      previous=q;
      if(batch&&!oven&&!attempts&&q.y===p.y&&inv['minecraft:furnace']&&solid(rise(q,-1)))
        return decision('place',{...q,block:'minecraft:furnace'},'Use the carried furnace as a solid wall of the night shelter.');
      return decision('place',{...q,block:'minecraft:'+stock},'Close an exposed side of the temporary night shelter.');
    };
    for(const dy of [0,1])for(const q of sides(p)){
      const side=rise(q,dy);
      if(solid(side))continue;
      return place(solid(rise(side,-1))?side:rise(side,-1));
    }
    const roof=rise(p,2);
    if(!solid(roof)){
      if(!sides(roof).some(solid)){
        const support=sides(roof).find(empty);
        if(support)return place(support);
      }
      return place(roof);
    }
    if(batch&&oven&&editDecision(client,'dig',oven).allowed)
      return decision('smelt',{...batch,campFurnace:oven},'Cook carried food inside the completed night shelter.');
    return decision('wait',{durationMs:2000},'Remain behind verified walls until dawn.');
  }};
}
