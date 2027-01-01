import {isAir,isFullBlock} from './navigation.js';
import {editDecision} from '../packages/omconnect/src/protection.js';
import {createTerrainTraveller} from './terrain-traveller.js';

const feet=p=>({x:Math.floor(p.x),y:Math.floor(p.y),z:Math.floor(p.z)});
const d=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
const name=n=>'minecraft:'+n;
const profession=e=>e.metadata?.villager_data?.villagerProfession;
const trade=(e,pay,receive,maxCost,minOutput=1)=>({priority:12,action:{skill:'tradeVillager',
  args:{entityId:e.id,pay:name(pay),receive:name(receive),maxCost,minOutput}},reason:'Use one affordable offer from an observed fletcher.'});

/** Opt-in foraging in a single-player world. Only trust a fletcher's
 * acknowledged offer. Never issue a payment on the strength of a job ID. */
export function createFletcherSupply({client,clock=Date.now,resourceFactory}){
  const paused=new Map(),stations=new Map(),plans=new Map();
  const travel=createTerrainTraveller({client,clock});
  const read=p=>client.world.blockAt(p);
  let working=null,station=null,bell=null,busy=false,checked=-Infinity,active=null;
  const cooldown=(id,ms)=>{
    if(paused.size>=128)paused.delete(paused.keys().next().value);
    paused.set(id,clock()+ms);
  };
  const available=id=>(paused.get(id)??0)<=clock();
  const search=(p)=>{
    if(busy||clock()-checked<5200||!client.world.findBlocks)return;
    busy=true;checked=clock();
    Promise.resolve(client.world.findBlocks({position:p,names:['bell','fletching_table'],radius:186,count:12})).then(r=>{
      if(client.state.dimension!=='minecraft:overworld')return;
      const target=r.blocks.find(b=>Math.abs(p.y-b.position.y)<50&&available('site/'+JSON.stringify(b.position)));
      if(target)bell={...target.position};
    }).catch(()=>{}).finally(()=>{busy=false;});
  };
  function gather(o,item,count){
    const key=item+'/'+count;
    if(!plans.has(key))plans.set(key,resourceFactory({[name(item)]:count}));
    working=plans.get(key);
    return working.react(o);
  }
  function react(o,{arrows=96,wantBow=true,replaceBow=false}={}){
    working=station=active=null;
    if(o.dimension!=='minecraft:overworld'||!o.self.position||o.self.health<12||o.self.onGround===false)return null;
    const inv=n=>o.inventory?.[name(n)]||0,p=o.self.position;
    const needBow=wantBow&&(replaceBow||!inv('bow')),needArrows=inv('arrow')<arrows;
    if(!needBow&&!needArrows)return null;
    const demand=Math.ceil(Math.max(0,arrows-inv('arrow'))/16)+(needBow?2:0);
    search(p);
    // A villager deep in an igloo cellar is not a surface village. Following
    // that entity on a horizontal walk would trap the expedition overhead.
    const villagers=[...client.entities.values()].filter(e=>e.name==='villager'&&e.position&&
      Math.abs(p.y-e.position.y)<=18&&!e.metadata?.baby&&!e.metadata?.is_baby&&d(p,e.position)<112&&available(e.id));
    const fletchers=villagers.filter(e=>profession(e)===7).sort((a,b)=>d(p,a.position)-d(p,b.position));
    const free=villagers.filter(e=>(profession(e)??0)===0&&!e.metadata?.custom_name&&available('job/'+e.id))
      .sort((a,b)=>d(p,a.position)-d(p,b.position));
    const vendor=fletchers[0]??free[0];
    if(!vendor){
      if(bell&&d(p,bell)<8){cooldown('site/'+JSON.stringify(bell),300000);bell=null;}
      if(!bell||!read(bell)||!['bell','fletching_table'].includes(read(bell).name))return null;
      active='site/'+JSON.stringify(bell);
      return travel.react(o,bell,{reason:'Look for a fletcher near an observed village workstation.'});
    }
    active=vendor.id;
    const pos=feet(vendor.position),distance=d(p,vendor.position);
    const employed=profession(vendor)===7;
    if(distance>10){
      return travel.react(o,pos,{vertical:Math.hypot(p.x-pos.x,p.z-pos.z)<16,reason:'Approach an observed villager for supplies.'});
    }
    if(employed&&inv('emerald')<demand&&inv('stick')<32&&available('sell/'+vendor.id)){
      return gather(o,'stick',Math.min(64,32*(demand-inv('emerald'))));
    }
    if(!employed&&!inv('fletching_table')&&!stations.has(vendor.id)){
      if(o.time?.timeOfDay>12000)return null;
      return gather(o,'fletching_table',1);
    }
    if(distance>2.8)return {priority:11,action:{skill:'navigate',args:{...pos,range:1,bridge:false,excavate:false,sprintJump:false}},
      reason:'Reach talking distance on a verified floor.'};
    if(employed){
      if(inv('stick')>=32&&inv('emerald')<demand&&available('sell/'+vendor.id))return trade(vendor,'stick','emerald',40);
      if(needArrows&&inv('emerald')>=1&&available('arrow/'+vendor.id))return trade(vendor,'emerald','arrow',1,16);
      if(needBow&&inv('emerald')>=2&&available('bow/'+vendor.id))return trade(vendor,'emerald','bow',3);
      cooldown(vendor.id,45000);
      return null;
    }
    if(stations.has(vendor.id)){
      if(clock()-stations.get(vendor.id)<14000)return {priority:11,action:{skill:'wait',args:{durationMs:700}},reason:'Wait for the villager to claim the fletching table.'};
      cooldown('job/'+vendor.id,240000);
      return null;
    }
    if(o.time?.timeOfDay>12000)return null;
    for(const [dx,dz] of [[1,0],[0,1],[-1,0],[0,-1],[1,1],[-1,-1],[1,-1],[-1,1]]){
      const q={x:pos.x+dx,z:pos.z+dz,y:pos.y};
      if(read(q)?.name!=='air'||!isAir(read({...q,y:q.y+1}))||!isFullBlock(read({...q,y:q.y-1}))||
        !editDecision(client,'place',q).allowed)continue;
      if([p,...villagers.map(e=>e.position)].some(v=>Math.abs(q.x+.5-v.x)<.86&&Math.abs(q.z+.5-v.z)<.86))continue;
      station=vendor.id;
      return {priority:11,action:{skill:'place',args:{...q,block:name('fletching_table')}},reason:'Place a fletching table beside an unemployed villager.'};
    }
    cooldown(vendor.id,15000);
    return null;
  }
  const recordResult=(e,a)=>{
    if(working)return working.recordResult?.(e,a);
    if(a?.skill==='place'&&station!=null&&e.outcome==='success'){
      if(stations.size>=64)stations.delete(stations.keys().next().value);
      stations.set(station,clock());
    }
    if(e.outcome==='failure'&&active!=null){
      if(a?.skill==='tradeVillager'){
        const item=a.args.receive.split(':').at(-1);
        cooldown((item==='emerald'?'sell':item)+'/'+active,20000);
      }else cooldown(active,15000);
    }
    travel.recordResult(e,a);
  };
  return {react,recordResult};
}
