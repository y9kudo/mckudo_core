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

/** Temporary overnight cover for an opt-in Overworld trek. Close the
 * walls before adding the roof. Re-evaluate every placement from blocks. */
export function createNightCamp({client,travelling=()=>true,clock=Date.now}){
  const read=p=>client.world.blockAt(p);
  let camp=null,cooldown=0,attempts=0,previous=null,sleepFailed=false;
  const solid=p=>isFullBlock(read(p))&&read(p).getProperties?.().waterlogged!==true;
  const empty=p=>isAir(read(p))&&editDecision(client,'place',p).allowed;
  const room=p=>solid(rise(p,-1))&&isAir(read(p))&&isAir(read(rise(p,1)))&&
    sides(p).every(q=>[0,1].every(y=>solid(rise(q,y))||empty(rise(q,y)))&&
      (solid(q)||solid(rise(q,-1))||empty(rise(q,-1))));
  return {id:'overmind:night-camp',apiVersion:1,attach(core){
    const finish=e=>{
      if(e.outcome==='failure'&&(e.rule==='overmind:night'||
         e.rule==='overmind:night-camp'&&e.skill==='prepareBed'))sleepFailed=true;
    };
    core.on('action:finish',finish);
    return ()=>core.off('action:finish',finish);
  },react(o){
    const time=o.time?.timeOfDay??client.time?.timeOfDay;
    const here=o.self?.position;
    if(o.dimension!=='minecraft:overworld'||!travelling()||!here||!Number.isFinite(time)||
      time<11600||time>23500||o.self.health<=0){camp=previous=null;attempts=0;sleepFailed=false;return idle;}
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
      if(materials.reduce((n,m)=>n+(inv['minecraft:'+m]??0),0)<14)return idle;
      if(!room(p)||Math.abs(here.x-p.x-.5)>.18||Math.abs(here.z-p.z-.5)>.18){
        for(const q of sides(p)){
          if(room(q))return decision('navigate',{...q,range:0,bridge:false,excavate:false,sprint:false,sprintJump:false},'Move to a level overnight site.');
        }
        return idle;
      }
      camp=p;
    }
    const place=q=>{
      const stock=materials.find(n=>inv['minecraft:'+n]>0);
      if(!stock||!empty(q))return idle;
      if(equal(previous,q))attempts++;else attempts=0;
      if(attempts>4){cooldown=clock()+10000;camp=previous=null;attempts=0;return idle;}
      previous=q;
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
    return decision('wait',{durationMs:2000},'Remain behind verified walls until dawn.');
  }};
}
