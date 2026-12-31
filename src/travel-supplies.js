import {isAir,isFullBlock} from './navigation.js';
import {editDecision} from '../packages/omconnect/src/protection.js';
import {traceVisibility} from '../packages/omconnect/src/visibility.js';
import {createWaterSupply} from './water-supply.js';
import {createTerrainTraveller} from './terrain-traveller.js';
import {hasOpenSky} from './home-route.js';
import {remainingDurability} from '../packages/omconnect/src/equipment.js';

const r=n=>'minecraft:'+n;
const available=(o,n)=>o.inventory?.[r(n)]??0;
const meat=['beef','porkchop','mutton','salmon','cod','chicken','rabbit'];
const meals=[...meat.map(n=>'cooked_'+n),'bread','baked_potato','golden_carrot','apple'];
const sum=(o,names)=>names.reduce((n,item)=>n+available(o,item),0);
const k=p=>[p.x,p.y,p.z].join('/');
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
const feet=p=>({x:Math.floor(p.x),y:Math.floor(p.y),z:Math.floor(p.z)});

export function travelStock(o){
  const arrows=available(o,'arrow'),snow=available(o,'snowball');
  const rations=sum(o,meals),raw=sum(o,meat);
  const blocks=sum(o,['dirt','cobblestone','cobbled_deepslate','tuff','granite','andesite','diorite']);
  return {arrows,snow,rations,raw,blocks,bow:available(o,'bow')>0};
}

/** Two independently usable kits. Snowballs are for crystals only. The
 * sword is needed even with a bow in case the last arrows are lost. */
export function endKit(o){
  const {arrows,bow,snow,rations,blocks}=travelStock(o);
  const count=n=>available(o,n);
  const equipped=Object.values(o.equipment??{}).map(x=>x?.item??x?.name);
  const owned=n=>count(n)>0||equipped.includes(r(n))||equipped.includes(n);
  const tier=s=>['iron','diamond','netherite'].some(m=>owned(m+'_'+s));
  const tools={};
  if(!tier('sword'))tools[r('iron_sword')]=1;
  if(!tier('chestplate'))tools[r('iron_chestplate')]=1;
  if(!tier('pickaxe')&&count('stone_pickaxe')<2)tools[r('stone_pickaxe')]=2;
  if(blocks<104)tools[r('cobblestone')]=104;
  const weapon=bow&&arrows>=128?'bow':snow>=32?'snowball':null;
  const waterReady=!count('bucket')||count('water_bucket')>0;
  const ready=weapon!==null&&rations>=9&&waterReady&&Object.keys(tools).length===0;
  return {ready,weapon,rations,tools};
}

/** Prepare food and ammunition as materials become available in transit.
 * All inventory tests are made again after each interaction. */
export function createTravelSupplies({client,clock=Date.now,resourceFactory}){
  const plans=new Map(),ignored=new Map();
  const travel=createTerrainTraveller({client,clock});
  const water=createWaterSupply({client,clock});
  let bearing=null,waypoint=null,until=0;
  const read=p=>client.world.blockAt(p);
  let working=null,active=null,scanTime=-Infinity,busy=false,places=[],committed=false;
  function departure(o){
    const kit=endKit(o);
    if(o.self?.health<=0||Object.keys(o.inventory??{}).length===0)committed=false;
    // Once the descent begins, consuming a ration or using a block must
    // not send the agent back up an unfinished staircase.
    if(kit.ready)committed=true;
    return {...kit,ready:committed};
  }
  const permitted=key=>(ignored.get(key)??0)<=clock();
  const skip=(key,ms)=>{
    if(ignored.size>=128)ignored.delete(ignored.keys().next().value);
    ignored.set(key,clock()+ms);
  };
  const gather=(o,n,count)=>{
    const key=n+'/'+count;
    if(plans.size>=48&&!plans.has(key))plans.delete(plans.keys().next().value);
    if(!plans.has(key))plans.set(key,resourceFactory({[r(n)]:count}));
    working=plans.get(key);active=n;
    const decision=working.react(o);
    if(!decision?.action&&!decision?.reason?.includes('planning'))skip(n,5000);
    return decision;
  };
  const scan=p=>{
    if(busy||clock()-scanTime<4200||!client.world.findBlocks)return;
    busy=true;scanTime=clock();
    Promise.resolve(client.world.findBlocks({names:['hay_block','cobweb'],position:{...p},radius:90,count:96}))
      .then(r=>{places=r.blocks;}).catch(()=>{places=[];}).finally(()=>{busy=false;});
  };
  function roam(o,home,{arrows=128}={}){
    if(o.dimension!=='minecraft:overworld'||!o.self?.position||o.self.onGround===false||o.self.health<14)return null;
    const p=feet(o.self.position),inv=n=>available(o,n);
    const string=!inv('bow')&&inv('string')<3,feathers=inv('arrow')<arrows&&!inv('feather');
    if(!string&&!feathers||!inv('iron_sword')||!inv('iron_pickaxe'))return null;
    if((o.entities??[]).some(e=>e.position&&e.visible!==false&&(string&&e.name==='spider'||feathers&&e.name==='chicken')&&distance(p,e.position)<26))return null;
    if(string&&travelStock(o).rations>=5){
      // Cobwebs in an abandoned mine can supply bow string without a
      // night fight. Approach only a loaded, permitted cluster.
      const webs=places.filter(b=>b.name===r('cobweb')&&read(b.position)?.name==='cobweb'&&
        Math.abs(p.y-b.position.y)<45&&permitted(k(b.position))&&editDecision(client,'dig',b.position).allowed);
      const target=webs.find(b=>webs.filter(w=>distance(b.position,w.position)<25).length>=3-inv('string'));
      if(target&&distance(target.position,p)>3){
        active=k(target.position);
        const step=travel.react(o,target.position,{vertical:true,reason:'Approach a confirmed group of cobwebs for bow string.'});
        if(step.action)return step;
        skip(active,30000);
      }
    }
    if(!hasOpenSky({position:p,getBlock:read,maxY:client.world.minY+client.world.height})&&p.y<59)return null;
    if(!waypoint||Math.hypot(p.x-waypoint.x,p.z-waypoint.z)<24||clock()>until){
      const heading=bearing??Math.atan2(p.z-(home?.z??p.z),p.x-(home?.x??p.x));
      const turn=waypoint&&clock()>until?Math.PI/2:0;
      const directions=[0,.6,-.6,1.2,-1.2,1.9,-1.9].map(delta=>{
        const angle=heading+turn+delta;
        const along=n=>({x:p.x+Math.round(n*Math.cos(angle)),y:62,z:p.z+Math.round(n*Math.sin(angle))});
        const water=[12,24,36,54,72,90].filter(n=>['water','lava'].includes(read(along(n))?.name)).length;
        return {angle,goal:along(220),score:water*1.5+Math.abs(delta)};
      });
      const best=directions.sort((a,b)=>a.score-b.score)[0];
      bearing=best.angle;waypoint=best.goal;until=clock()+180000;
    }
    return travel.react(o,waypoint,{reason:'Search new ground for a fletcher, string and feathers.'});
  }
  function react(o,{arrows=128,stocking=false,allowSnow=false}={}){
    active=working=null;
    const p=o.self?.position,inv=n=>available(o,n);
    if(!p||o.dimension!=='minecraft:overworld'||o.self.health<=6||o.self.onGround===false)return null;
    const {raw,rations,bow,snow}=travelStock(o);
    const food=raw+rations,ready=inv('arrow')>=arrows&&bow||allowSnow&&snow>=32;
    const danger=o.entities?.some(e=>e.hostile&&e.visible!==false&&e.position&&distance(e.position,p)<12);
    if(danger)return null;
    const action=(skill,args,reason,tag)=>{active=tag;return {priority:12,action:{skill,args},reason};};
    if(inv('cobblestone')>=3&&client.registry?.items&&client.inventory?.items&&permitted('stone_pickaxe')&&
       !client.inventory.items().some(x=>x.name?.endsWith('_pickaxe')&&remainingDurability(x,client.registry)>1)){
      return gather(o,'stone_pickaxe',1);
    }
    const fill=permitted('bucket')&&water.react(o);
    if(fill){active='bucket';working=water;return fill;}
    if(!ready&&!bow&&inv('string')>=3&&permitted('bow'))return gather(o,'bow',1);
    if(!ready&&inv('feather')&&(inv('flint')||inv('gravel'))&&permitted('arrow')){
      const batches=Math.min(4,inv('feather'),inv('flint')+inv('gravel'));
      return gather(o,'arrow',inv('arrow')+4*batches);
    }
    if(inv('wheat')>=3&&rations<16&&permitted('bread'))return gather(o,'bread',inv('bread')+Math.floor(inv('wheat')/3));
    if(inv('hay_block')>0&&rations<16&&permitted('wheat'))return gather(o,'wheat',inv('wheat')+9);
    if(raw>0&&rations<16&&(raw>=3||o.self.food<19||stocking)){
      const toCook=meat.filter(n=>inv(n)&&permitted('cooked_'+n)).sort((a,b)=>inv(b)-inv(a))[0];
      if(toCook&&(inv('furnace')||inv('cobblestone')>=8||o.world?.sampledBlocks?.some(b=>b.name===r('furnace')))){
        return gather(o,'cooked_'+toCook,inv('cooked_'+toCook)+Math.min(2,inv(toCook)));
      }
    }
    if(food<16||!ready&&!bow)scan(p);
    const logs=Object.entries(o.inventory??{}).reduce((s,[n,v])=>s+(/_log$/.test(n)?v:0),0);
    const tools=inv('iron_sword')||inv('stone_sword')||inv('diamond_sword');
    for(const source of places){
      const q=source.position,tag=k(q),b=read(q);
      if(!permitted(tag)||!b||source.name!==r(b.name)||!editDecision(client,'dig',q).allowed)continue;
      if(b.name==='hay_block'&&food>=16||b.name==='cobweb'&&(!tools||ready||bow||inv('string')>=3))continue;
      const d=distance(p,q);
      if(d>72||Math.abs(q.y-p.y)>9)continue;
      const eye={...p,y:p.y+1.62},target={x:q.x+.5,y:q.y+.5,z:q.z+.5};
      if(distance(eye,target)<=4.25&&traceVisibility({origin:eye,target,getBlock:a=>k(a)===tag?{shapes:[]}:read(a),maxDistance:4.3}).visible)
        return action('dig',{...q,block:source.name},'Gather a nearby ingredient for the journey.',tag);
      if(d<4||!isAir(read({...q,y:q.y+1}))||!isFullBlock(read({...q,y:q.y-1})))continue;
      return action('navigate',{...q,range:2,bridge:false,excavate:false,sprintJump:false},'Walk to a visible source of travel supplies.',tag);
    }
    if(!ready&&snow<48&&inv('stone_shovel')&&permitted('snow')&&inv('arrow')<24){
      const c=feet(p);
      for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]]){
        const q={x:c.x+dx,y:c.y,z:c.z+dz};
        if(read(q)?.name!=='snow'||!isFullBlock(read({...q,y:q.y-1}))||!editDecision(client,'dig',q).allowed)continue;
        return action('dig',{...q,block:r('snow')},'Carry snowballs for exposed End crystals.','snow');
      }
    }
    if(tools&&(food<12||inv('feather')<16&&!ready)){
      const animals=(o.entities??[]).filter(e=>!e.isBaby&&!e.named&&e.kind!=='player'&&e.position&&
        (food<12&&['cow','sheep','pig'].includes(e.name)||((food<2&&o.self.food<16)||(stocking&&food<10))&&e.name==='rabbit'||!ready&&e.name==='chicken')&&
        Math.abs(e.position.y-p.y)<12&&distance(e.position,p)<64&&permitted('prey/'+e.id));
      for(const e of animals.sort((a,b)=>distance(a.position,p)-distance(b.position,p))){
        const d=distance(e.position,p);
        if(d<3||e.visible!==false&&d<=18)continue;
        const tag='prey/'+e.id;
        skip(tag,20000);
        return action('navigate',{...feet(e.position),range:2,bridge:false,excavate:false,maxDrop:2,sprintJump:false},
          'Approach an observed adult animal for food or feathers.',tag);
      }
    }
    if(stocking&&logs<2&&permitted('stick')&&inv('stick')<2)return gather(o,'stick',4);
    return null;
  }
  return {react,departure,roam,recordResult(event,action){
    working?.recordResult?.(event,action);
    if(!working)travel.recordResult(event,action);
    if(event.outcome==='failure'&&active)skip(active,20000);
  }};
}
