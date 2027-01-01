import {isAir,isFullBlock,isHazard,planRoute} from './navigation.js';
import {editDecision} from '../packages/omconnect/src/protection.js';
import {traceVisibility} from '../packages/omconnect/src/visibility.js';
import {createWaterSupply} from './water-supply.js';
import {bedWoolPlan} from './hunting.js';
import {createTerrainTraveller,nearbyCreeper,surfaceCourse} from './terrain-traveller.js';
import {hasOpenSky} from './home-route.js';
import {remainingDurability} from '../packages/omconnect/src/equipment.js';
import {maximumDurability} from '../packages/omconnect/src/durability.js';
import {isLogMaterial} from './taxonomy.js';
import {lastBenchPlank} from './mine-timber.js';

const r=n=>'minecraft:'+n;
const available=(o,n)=>o.inventory?.[r(n)]??0;
const meat=['beef','porkchop','mutton','salmon','cod','chicken','rabbit'];
const meals=[...meat.map(n=>'cooked_'+n),'bread','baked_potato','golden_carrot','apple'];
const sum=(o,names)=>names.reduce((n,item)=>n+available(o,item),0);
const k=p=>[p.x,p.y,p.z].join('/');
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
const feet=p=>({x:Math.floor(p.x),y:Math.floor(p.y),z:Math.floor(p.z)});

export function travelStock(o,client){
  const arrows=available(o,'arrow'),snow=available(o,'snowball');
  const rations=sum(o,meals),raw=sum(o,meat);
  const blocks=sum(o,['dirt','cobblestone','cobbled_deepslate','tuff','granite','andesite','diorite']);
  let bow=available(o,'bow')>0;
  if(bow&&client?.registry?.items&&client.inventory?.items){
    // A mob drop can already be at its durability limit. Budget one
    // point per arrow, without relying on random Unbreaking results.
    const shots=client.inventory.items().filter(i=>i.name==='bow').reduce((n,i)=>
      n+Math.max(0,remainingDurability(i,client.registry)),0);
    bow=shots>=Math.max(1,crystalReserve-snow);
  }
  return {arrows,snow,rations,raw,blocks,bow};
}

// Budget three attempts per crystal plus two spares. An iron or better
// sword remains mandatory for perches when the projectiles are spent.
export const crystalReserve=32;
const endBlocks=104;
export function crystalWeapon({arrows,bow,snow}){
  if(bow&&arrows>0&&arrows+snow>=crystalReserve)return 'bow';
  return snow>=crystalReserve?'snowball':null;
}

// Account for sticks in complete crafting batches and only carry enough
// wood for a new workbench when one is not already in the inventory.
function logTarget(o,sticks){
  const table=available(o,'crafting_table')?0:4;
  const boardsForSticks=2*Math.ceil(Math.max(0,sticks-available(o,'stick'))/4);
  let boards=0,logs=0;
  for(const [id,n] of Object.entries(o.inventory)){
    if(id.endsWith('_planks'))boards+=n;
    if(isLogMaterial(id)){logs+=n;boards+=n*(id.endsWith('bamboo_block')?2:4);}
  }
  const needed=Math.ceil((table+boardsForSticks-boards)/4);
  return needed>0?logs+needed:0;
}

/** Only count ammunition that can actually be launched. */
export function endKit(o,client,requireWater=false,portal=null){
  const {arrows,bow,snow,rations,blocks}=travelStock(o,client);
  const count=n=>available(o,n);
  const equipped=Object.values(o.equipment??{}).map(x=>x?.item??x?.name);
  const owned=n=>count(n)>0||equipped.includes(r(n))||equipped.includes(n);
  const tier=s=>['iron','diamond','netherite'].some(m=>owned(m+'_'+s));
  const tools={};
  if(!tier('sword'))tools[r('iron_sword')]=1;
  if(!tier('chestplate'))tools[r('iron_chestplate')]=1;
  if(!tier('pickaxe')&&count('stone_pickaxe')<2)tools[r('stone_pickaxe')]=2;
  // Check the combined working life before committing to the descent.
  // The resource planner already discounts tools on their last point.
  if(client?.registry?.items&&client.inventory?.items){
    const items=client.inventory.items();
    const life=i=>Math.max(0,remainingDurability(i,client.registry)-1);
    const usable=name=>items.filter(i=>i.name===name&&life(i)>0).length;
    const swords=items.filter(i=>/^(iron|diamond|netherite)_sword$/.test(i.name));
    const picks=items.filter(i=>/^(stone|iron|diamond|netherite)_pickaxe$/.test(i.name));
    if(swords.length&&swords.reduce((n,i)=>n+life(i),0)<40)tools[r('iron_sword')]=usable('iron_sword')+1;
    // About sixty levels of stairs, with three blocks per level.
    const uses=picks.reduce((n,i)=>n+life(i),0);
    const shortage=180-uses;
    const fresh=Math.max(1,(maximumDurability(client.registry.itemsByName?.stone_pickaxe,client.registry)??131)-1);
    if(picks.length&&shortage>0){
      const required=usable('stone_pickaxe')+Math.ceil(shortage/fresh);
      tools[r('stone_pickaxe')]=Math.max(tools[r('stone_pickaxe')]??0,required);
    }
    // Allow two cuts per level on a steep stair, plus some horizontal
    // work and the roof. Carry wood for replacements on long approaches
    // without occupying extra slots with tools before they are needed.
    const p=o.self?.position;
    if(portal&&p&&p.y>portal.y+32&&picks.length&&count('cobblestone')>=6){
      const projected=Math.min(390,Math.ceil(2*(p.y-portal.y)+Math.min(112,Math.hypot(p.x-portal.x,p.z-portal.z)/2)+20));
      const spares=Math.min(2,Math.ceil((projected-uses)/fresh));
      const logs=spares>0&&logTarget(o,2*spares);
      if(logs)tools['#logs']=logs;
      // A workbench used at dusk is left at the campsite. When room and
      // wood are available, turn a spare into a tool before a long descent.
      else if(spares>0&&o.self.freeInventorySlots>=3&&usable('stone_pickaxe')>0&&
          usable('stone_pickaxe')<4&&!tools[r('stone_pickaxe')]){
        tools[r('stone_pickaxe')]=usable('stone_pickaxe')+1;
      }
    }
  }
  if(blocks<endBlocks)tools[r('cobblestone')]=endBlocks;
  const weapon=crystalWeapon({arrows,bow,snow});
  if(requireWater&&!count('bucket')&&!count('water_bucket'))tools[r('bucket')]=1;
  const waterReady=(!requireWater&&!count('bucket'))||count('water_bucket')>0;
  const ready=weapon!==null&&rations>=9&&waterReady&&Object.keys(tools).length===0;
  return {ready,weapon,rations,tools};
}

/** Prepare food and ammunition as materials become available in transit.
 * All inventory tests are made again after each interaction. */
export function createTravelSupplies({client,clock=Date.now,resourceFactory,requireWater=false}){
  const plans=new Map(),ignored=new Map();
  const travel=createTerrainTraveller({client,clock});
  const water=createWaterSupply({client,clock});
  let bearing=null,waypoint=null,until=0;
  let pursuit=null,preparingMeals=false,huntAfter=0;
  let snowSites=[],scanningSnow=false,lastSnow=-Infinity;
  let webTrip=null;
  const read=p=>client.world.blockAt(p);
  let working=null,active=null,scanTime=-Infinity,busy=false,places=[],committed=false;
  function departure(o,portal){
    const kit=endKit(o,client,requireWater,portal);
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
    if(!plans.has(key))plans.set(key,resourceFactory({[n.startsWith('#')?n:r(n)]:count}));
    working=plans.get(key);active=n;
    const decision=working.react(o);
    if(!decision?.action&&!decision?.reason?.includes('planning'))skip(n,5000);
    return decision;
  };
  const scan=(p,wide)=>{
    if(busy||clock()-scanTime<4200||!client.world.findBlocks)return;
    busy=true;scanTime=clock();
    const radius=wide?200:112,count=wide?384:192;
    Promise.resolve(client.world.findBlocks({names:['hay_block','cobweb','spawner'],position:{...p},radius,count,
      maxVisited:wide?750000:250000}))
      .then(({blocks,truncated})=>{
        const traps=blocks.filter(b=>b.name===r('spawner'));
        // Keep a margin around the target. Do not infer an absence of
        // spawners when the outer part of the scan was cut short.
        const safeRange=truncated?0:(blocks.length>=count?distance(p,blocks.at(-1).position):radius)-25;
        places=blocks.filter(b=>b.name===r('hay_block')||b.name===r('cobweb')&&
          distance(p,b.position)<=safeRange&&!traps.some(t=>distance(t.position,b.position)<24));
      }).catch(()=>{places=[];}).finally(()=>{busy=false;});
  };

  // A spider just outside the defensive radius can supply bow string.
  // Walk only to a verified stopping point. Combat, loot and crafting
  // still need separate observations and may take priority at any time.
  function stringApproach(o){
    const p=o.self.position,day=o.time?.timeOfDay,armour=o.equipment?.chest;
    if(!(day>=0&&day<11000&&o.self.health>=18&&o.self.food>=16&&o.self.onGround)||
       !/(?:^|:)(?:iron|diamond|netherite)_chestplate$/.test(armour?.item??armour?.name)||
       !['iron','diamond','netherite'].some(n=>available(o,n+'_sword'))||
       !(available(o,'shield')||o.self.shieldAvailable)||o.self.shieldDisabled||
       clock()<huntAfter||!permitted('spider'))return null;
    const entities=o.entities??[];
    const target=entities.find(e=>e.name==='spider'&&e.kind!=='player'&&e.hostile&&e.visible===true&&
      !e.named&&e.position&&Math.abs(e.position.y-p.y)<=3&&distance(p,e.position)>8&&distance(p,e.position)<=20);
    if(!target||entities.some(e=>e!==target&&(e.hostile||e.kind==='player'||e.name==='player')&&
       (!e.position||Math.min(distance(p,e.position),distance(target.position,e.position))<20)))return null;
    const route=planRoute({start:feet(p),goal:feet(target.position),getBlock:read,
      range:5,maxDrop:1,maxNodes:180,maxDistance:20});
    if(route.status!=='planned'||route.steps.length>18||distance(route.target,target.position)>7)return null;
    active='spider';
    return {priority:12,action:{skill:'navigate',args:{...route.target,range:0,bridge:false,
      excavate:false,maxDrop:1,sprintJump:false}},reason:'Approach an isolated daylight spider for missing bow string.'};
  }

  function seekString(o){
    const p=o.self.position,needed=3-available(o,'string');
    // findBlocks searches only loaded columns. A distant mine at the
    // edge of the view may hide a spawner just across the chunk border.
    const margin=[-24,-8,8,24];
    const covered=q=>margin.every(x=>margin.every(z=>read({x:q.x+x,y:q.y,z:q.z+z})));
    const webs=places.filter(b=>b.name===r('cobweb')&&distance(p,b.position)<=175&&
      read(b.position)?.name==='cobweb'&&permitted(k(b.position))&&editDecision(client,'dig',b.position).allowed&&
      !o.entities?.some(e=>e.hostile&&e.position&&distance(b.position,e.position)<16)&&covered(b.position));
    const cluster=webs.filter(b=>webs.filter(w=>distance(w.position,b.position)<=18).length>=needed);
    // Prefer a longer surface walk to a costly shaft. Keep the choice
    // stable across scans while the agent is making progress.
    const cost=({position:q})=>Math.hypot(q.x-p.x,q.z-p.z)+3*Math.abs(q.y-p.y);
    const target=cluster.find(b=>k(b.position)===webTrip?.key)??cluster.sort((a,b)=>cost(a)-cost(b))[0];
    if(!target)return null;
    const q=target.position,tag=k(q),d=distance(p,q);
    if(p.y-q.y>16&&permitted('#logs')){
      const batches=Math.ceil(Math.max(0,crystalReserve-available(o,'arrow')-available(o,'snowball'))/4);
      const logs=logTarget(o,3+batches+2);
      if(logs&&o.world?.sampledBlocks?.some(b=>b.position&&isLogMaterial(b.name)&&distance(p,b.position)<=16&&
        r(read(b.position)?.name)===b.name&&editDecision(client,'dig',b.position).allowed)){
        const wood=gather(o,'#logs',logs);
        if(wood?.action)return wood;
        working=active=null;
      }
    }
    // A shelter, a meal or a fight may supersede a proposed move.
    // Count only actions that ran. Changing the selected web inside a
    // single patch must not reset a repeated unsuccessful approach.
    if(!webTrip||webTrip.needed!==needed||distance(webTrip.anchor,q)>18){
      webTrip={key:tag,anchor:q,best:d,needed,attempts:0};
    }else{
      webTrip.key=tag;
      const gap=distance(p,webTrip.anchor);
      if(webTrip.best>gap+1){webTrip.best=gap;webTrip.attempts=0;}
    }
    if(webTrip.attempts>=16){
      for(const b of places)if(b.name===r('cobweb')&&distance(webTrip.anchor,b.position)<=18)skip(k(b.position),180000);
      webTrip=null;
      return null;
    }
    const vertical=Math.hypot(q.x-p.x,q.z-p.z)<=24;
    const step=travel.react(o,q,{vertical,reserveBlocks:endBlocks,reason:'Reach an observed cobweb cluster for the missing bow string.'});
    if(!step?.action){skip(tag,45000);return null;}
    active=tag;
    return step;
  }
  // Dense snow must not crowd hay or cobwebs out of the supply scan.
  function scoutSnow(o,wide){
    const p=o.self.position,base=feet(p);
    if(!scanningSnow&&clock()-lastSnow>=5500&&client.world.findBlocks){
      scanningSnow=true;lastSnow=clock();
      Promise.resolve(client.world.findBlocks({names:['snow','snow_block'],position:{...p},radius:wide?200:112,count:40}))
        .then(result=>{snowSites=result.blocks.map(b=>b.position);})
        .catch(()=>{snowSites=[];}).finally(()=>{scanningSnow=false;});
    }
    const eye={...p,y:p.y+1.62};
    let destination=null;
    for(const q of snowSites){
      if(q.x===base.x&&q.z===base.z||!permitted(k(q)))continue;
      const distant=Math.abs(q.y-base.y)>40||distance(p,q)>112;
      if(distant&&(!wide||distance(p,q)>200||Math.abs(q.y-base.y)>96||
        o.entities?.some(e=>e.hostile&&e.position&&distance(e.position,q)<16)||
        snowSites.filter(s=>distance(s,q)<=18&&['snow','snow_block'].includes(read(s)?.name)).length<8))continue;
      const b=read(q);
      if(!['snow','snow_block'].includes(b?.name)||!isFullBlock(read({...q,y:q.y-1}))||
         !isAir(read({...q,y:q.y+1}))||!editDecision(client,'dig',q).allowed)continue;
      const target={x:q.x+.5,y:q.y+.5,z:q.z+.5};
      if(distance(eye,target)<=4.25){
        if(!traceVisibility({origin:eye,target,maxDistance:4.3,getBlock:a=>k(a)===k(q)?{shapes:[]}:read(a)}).visible)continue;
        active=k(q);
        return {priority:12,action:{skill:'dig',args:{...q,block:r(b.name)}},reason:'Harvest a verified snow source for crystal shots.'};
      }
      if(!destination)destination=q;
    }
    if(!destination)return null;
    active=k(destination);
    const step=travel.react(o,destination,{vertical:Math.hypot(p.x-destination.x,p.z-destination.z)<24,
      reserveBlocks:wide?endBlocks:0,reason:'Approach snow observed along the route.'});
    if(step.action)return step;
    skip(active,30000);
    return null;
  }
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
    // Let the resource planner lead a deep initial ascent. Once the
    // surface search starts, keep one travel history on both sides of a
    // ravine lip. Switching at every crossing used to undo the last climb.
    const maxY=client.world.minY+client.world.height||320;
    if(!waypoint&&p.y<59&&!hasOpenSky({position:p,getBlock:read,maxY}))return null;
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
    const course=surfaceCourse(p,waypoint,read,maxY);
    // A long sloping cavern can offer more horizontal progress than a
    // short staircase. Rank the climb first until the roof clears.
    const goal=course.vertical?{...p,y:course.goal.y}:course.goal;
    return travel.react(o,goal,{vertical:course.vertical,reason:course.vertical?
      'Climb toward daylight while searching for bow supplies.':
      'Search new ground for a fletcher, string and feathers.'});
  }
  function cook(o,{raw,rations},stocking){
    if(!raw||rations>=16||raw<3&&o.self.food>=19&&!stocking)return null;
    // A 20-second batch is vulnerable to an approaching mob, even if
    // foliage or a bend in a hillside currently obscures it.
    const p=o.self.position;
    if(o.self.food>8&&o.entities?.some(e=>e.hostile&&e.position&&
       Math.abs(e.position.y-p.y)<6&&distance(e.position,p)<20))return null;
    const inv=n=>available(o,n);
    const toCook=meat.filter(n=>inv(n)&&permitted('cooked_'+n)).sort((a,b)=>inv(b)-inv(a))[0];
    if(toCook&&(inv('furnace')||inv('cobblestone')>=8||o.world?.sampledBlocks?.some(b=>b.name===r('furnace')))){
      return gather(o,'cooked_'+toCook,inv('cooked_'+toCook)+Math.min(2,inv(toCook)));
    }
    return null;
  }
  function react(o,{arrows=128,stocking=false,allowSnow=false,mealsOnly=false}={}){
    active=working=null;
    const p=o.self?.position,inv=n=>available(o,n);
    if(!p||o.dimension!=='minecraft:overworld'||o.self.health<=6||o.self.onGround===false)return null;
    const stock=travelStock(o,allowSnow?client:null),{raw,rations,bow,snow}=stock;
    const food=raw+rations,ready=allowSnow?!!crystalWeapon(stock):inv('arrow')>=arrows&&bow;
    if(nearbyCreeper(p,o.entities))huntAfter=clock()+8000;
    if(!mealsOnly&&allowSnow&&!ready&&!bow&&inv('string')<3&&rations>=6&&
       snow+inv('arrow')+inv('feather')*4>=crystalReserve){
      const step=stringApproach(o);
      if(step)return step;
    }
    const danger=o.entities?.some(e=>e.hostile&&e.visible!==false&&e.position&&distance(e.position,p)<12);
    if(danger)return null;
    if(mealsOnly){
      // Cook what is already on hand before the first crossing. A later
      // rescue trip should not spend the pickup window tending a furnace.
      if(stocking)return rations<9?cook(o,stock,true):null;
      if(rations>=4||!raw)preparingMeals=false;
      else if(rations<2)preparingMeals=true;
      return preparingMeals?cook(o,stock,rations>0):null;
    }
    const action=(skill,args,reason,tag)=>{active=tag;return {priority:12,action:{skill,args},reason};};
    if(inv('cobblestone')>=3&&client.registry?.items&&client.inventory?.items&&permitted('stone_pickaxe')&&
       !client.inventory.items().some(x=>x.name?.endsWith('_pickaxe')&&remainingDurability(x,client.registry)>1)){
      return gather(o,'stone_pickaxe',1);
    }
    const fill=permitted('bucket')&&water.react(o);
    if(fill){active='bucket';working=water;return fill;}
    if(stocking&&allowSnow&&!ready&&!bow&&permitted('beam')&&
      snow+inv('arrow')+inv('feather')*4>=crystalReserve){
      const beam=lastBenchPlank(client,o);
      if(beam)return action('dig',beam,'Recover the final workbench plank from a clear overhead rail beam.','beam');
    }
    if(!ready&&!bow&&inv('string')>=3&&permitted('bow'))return gather(o,'bow',inv('bow')+1);
    const deficit=(allowSnow?crystalReserve-snow:arrows)-inv('arrow');
    const needFeathers=deficit>4*inv('feather');
    if(deficit>0&&inv('feather')&&permitted('arrow')){
      // Allow the resource planner to mine and reuse gravel while passing
      // a verified patch. Never start a trip to a distant deposit for this.
      const carried=inv('flint')+inv('gravel');
      const prospect=stocking&&rations>=9&&o.self.health>=14&&inv('iron_pickaxe')&&inv('stone_shovel');
      const local=!carried&&allowSnow&&bow&&o.world?.sampledBlocks?.some(({name,position:q})=>{
        if(name!==r('gravel')||!q||distance(p,q)>(prospect?24:6)||read(q)?.name!=='gravel'||
          !editDecision(client,'dig',q).allowed)return false;
        const above=read({...q,y:q.y+1});
        return (isAir(above)||prospect&&isFullBlock(above)&&!/sand$|gravel|powder$|anvil|dripstone/.test(above.name))&&
          [[0,1,0],[1,0,0],[-1,0,0],[0,0,1],[0,0,-1]].every(([x,y,z])=>{
            const b=read({x:q.x+x,y:q.y+y,z:q.z+z});
            return b&&!isHazard(b)&&b.getProperties?.().waterlogged!==true;
          });
      });
      const batches=Math.min(4,inv('feather'),Math.ceil(deficit/4),carried||(local?1:0));
      if(batches>0)return gather(o,'arrow',inv('arrow')+4*batches);
    }
    if(inv('wheat')>=3&&rations<16&&permitted('bread'))return gather(o,'bread',inv('bread')+Math.floor(inv('wheat')/3));
    if(inv('hay_block')>0&&rations<16&&permitted('wheat'))return gather(o,'wheat',inv('wheat')+9);
    const meal=cook(o,stock,stocking);
    if(meal)return meal;
    const wide=stocking&&allowSnow&&rations>=9&&o.self.health>=14;
    if(food<16||!ready&&!bow)scan(p,wide&&!ready&&!bow&&!needFeathers);
    const logs=Object.entries(o.inventory??{}).reduce((s,[n,v])=>s+(isLogMaterial(n)?v:0),0);
    const tools=inv('iron_sword')||inv('stone_sword')||inv('diamond_sword');
    const seekWeb=stocking&&allowSnow&&!ready&&!bow&&!needFeathers&&inv('string')<3&&rations>=9&&
      tools&&inv('iron_pickaxe')&&o.self.health>=14;
    for(const source of places){
      const q=source.position,tag=k(q),b=read(q);
      if(!permitted(tag)||!b||source.name!==r(b.name)||!editDecision(client,'dig',q).allowed)continue;
      if(b.name==='hay_block'&&food>=16||b.name==='cobweb'&&(!tools||ready||bow||inv('string')>=3))continue;
      const d=distance(p,q);
      if(d>72||Math.abs(q.y-p.y)>9)continue;
      const eye={...p,y:p.y+1.62},target={x:q.x+.5,y:q.y+.5,z:q.z+.5};
      if(distance(eye,target)<=4.25&&traceVisibility({origin:eye,target,getBlock:a=>k(a)===tag?{shapes:[]}:read(a),maxDistance:4.3}).visible)
        return action('dig',{...q,block:source.name},'Gather a nearby ingredient for the journey.',tag);
      if(b.name==='cobweb'&&seekWeb)continue;
      if(d<4||!isAir(read({...q,y:q.y+1}))||!isFullBlock(read({...q,y:q.y-1})))continue;
      return action('navigate',{...q,range:2,bridge:false,excavate:false,sprintJump:false},'Walk to a visible source of travel supplies.',tag);
    }
    if(!ready&&snow<48&&inv('stone_shovel')&&permitted('snow')&&(allowSnow||!bow||inv('arrow')<24)){
      const c=feet(p);
      for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]]){
        const q={x:c.x+dx,y:c.y,z:c.z+dz};
        if(read(q)?.name!=='snow'||!isFullBlock(read({...q,y:q.y-1}))||!editDecision(client,'dig',q).allowed)continue;
        return action('dig',{...q,block:r('snow')},'Carry snowballs for exposed End crystals.','snow');
      }
      if(allowSnow){
        const plan=scoutSnow(o,wide);
        if(plan)return plan;
      }
    }
    if(seekWeb){
      const seek=seekString(o);
      if(seek)return seek;
    }
    // A distant observation is a walking hint. Only the close-range
    // hunter can select a verified adult after the approach.
    const time=o.time?.timeOfDay;
    const wool=allowSnow&&!stocking&&time>=0&&time<11000&&bedWoolPlan(o);
    const finishBed=wool?.count>0;
    if(tools&&(food<12||needFeathers||finishBed)&&clock()>=huntAfter){
      // Reaching the previous position of a moving animal is not a
      // harvest. Bound detours across the whole flock, even if IDs change.
      const ammunition=inv('arrow')+snow+inv('feather')*4;
      const fleece=wool?.count??0;
      if(!pursuit||food>pursuit.food||ammunition>pursuit.ammunition||fleece>pursuit.fleece||clock()>=pursuit.until)
        pursuit={food,ammunition,fleece,attempts:0,until:clock()+60000};
      if(pursuit.attempts>=3&&food>=4)return null;
      const animals=(o.entities??[]).filter(e=>!e.isBaby&&!e.named&&e.kind!=='player'&&e.position&&
        (food<12&&['cow','sheep','pig'].includes(e.name)||((food<2&&o.self.food<16)||(stocking&&food<10))&&e.name==='rabbit'||
         needFeathers&&e.name==='chicken'||finishBed&&wool.matches(e))&&
        Math.abs(e.position.y-p.y)<12&&distance(e.position,p)<64&&permitted('prey/'+e.id));
      const cost=e=>distance(e.position,p)-(finishBed&&food>=4&&wool.matches(e)?24:0);
      for(const e of animals.sort((a,b)=>cost(a)-cost(b))){
        const d=distance(e.position,p);
        if(d<3||e.visible!==false&&d<=18)continue;
        const tag='prey/'+e.id;
        skip(tag,20000);
        return action('navigate',{...feet(e.position),range:2,bridge:false,excavate:false,maxDrop:2,sprintJump:false},
          finishBed&&wool.matches(e)?'Look for matching wool to complete a bed before dusk.':
            'Approach an observed adult animal for food or feathers.',tag);
      }
    }
    if(stocking&&logs<2&&permitted('stick')&&inv('stick')<2)return gather(o,'stick',4);
    return null;
  }
  return {react,departure,roam,stock:o=>travelStock(o,client),recordResult(event,action){
    if(webTrip&&active===webTrip.key&&event.outcome!=='cancelled'&&action){
      const opened=event.outcome==='success'&&action.skill==='dig';
      webTrip.attempts=opened?Math.max(0,webTrip.attempts-4):webTrip.attempts+1;
    }
    if(active==='spider'&&action?.skill==='navigate')skip('spider',20000);
    if(active?.startsWith('prey/')&&action?.skill==='navigate'&&event.outcome==='cancelled')huntAfter=clock()+8000;
    if(pursuit&&active?.startsWith('prey/')&&action?.skill==='navigate'&&event.outcome!=='cancelled'){
      pursuit.attempts++;
      pursuit.until=clock()+60000;
    }
    working?.recordResult?.(event,action);
    if(!working)travel.recordResult(event,action);
    if(event.outcome==='failure'&&active)skip(active,20000);
  }};
}
