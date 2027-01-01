// Opt-in for a dedicated Survival world. Track the player's last observed
// death and walk back without editing terrain. Loot remains server-owned.
import {planRoute} from './navigation.js';
const point=p=>p&&['x','y','z'].every(k=>Number.isFinite(p[k]));
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
const expires=site=>site.crossDimension?Math.min(site.at+1800000,
  Math.max(site.at+600000,(site.outsideAt??site.at)+275000)):site.at+275000;
const value=id=>/obsidian|diamond|blaze_rod|ender_pearl|ender_eye/.test(id)?3:
  /_sword|shield|_helmet|_leggings|_boots|_chestplate|_pickaxe|bow|arrow|flint_and_steel/.test(id)?2:1;
export function createDeathRecovery({client,clock=Date.now,memory}){
  let last=null,pending=null,attempt=0,emptySince=0,selected=null;
  const blocked=new Map();
  function note(data){
    if(!point(data?.position)||typeof data.dimension!=='string'||!Number.isFinite(data.at))return;
    const {x,y,z}=data.position;
    const site={position:{x,y,z},dimension:data.dimension,at:data.at};
    if(data.crossDimension===true&&['minecraft:the_nether','minecraft:the_end'].includes(site.dimension))site.crossDimension=true;
    if(site.crossDimension&&Number.isFinite(data.outsideAt)&&data.outsideAt>=site.at&&data.outsideAt<=site.at+1800000)
      site.outsideAt=data.outsideAt;
    // A death during the return should not erase the older, expiring site.
    if(last?.dimension==='minecraft:the_end'&&site.dimension==='minecraft:overworld'&&
       site.at>=last.at&&site.at<=expires(last)){
      last.crossDimension=true;
      last.outsideAt=site.at;
      return;
    }
    if(last&&last.dimension===site.dimension&&site.at>=last.at&&site.at<=expires(last)&&
        distance(site.position,last.position)>14){pending=site;return;}
    last=site;
    attempt=0;emptySince=0;blocked.clear();
  }
  note(memory);
  if(last&&memory?.pending)note(memory.pending);
  function advance(){
    const next=pending;
    last=pending=null;
    if(next)note(next);
  }
  const inactive={action:null,reason:'No active recovery site.'};
  const reactor={id:'overmind:recover-drops',apiVersion:1,failureScope:'action',managesRetries:true,
    react(o){
      selected=null;
      const now=clock(),p=o.self?.position;
      // Chunks can unload while the only player travels back through another
      // dimension. Give that trip a bounded search window. Only a new
      // observation of the actual drop can authorize pickup.
      if(o.dimension==='minecraft:overworld'){
        for(const site of [last,pending]){
          if(!site||!['minecraft:the_nether','minecraft:the_end'].includes(site.dimension)||
             now<(site.outsideAt??site.at)||now>expires(site))continue;
          if(now-site.at<=275000)site.crossDimension=true;
          if(site.crossDimension)site.outsideAt=now;
        }
      }
      while(last&&(now<(last.outsideAt??last.at)||now>expires(last)||attempt>=8))advance();
      if(!last||!point(p)||o.dimension!==last.dimension||!(o.self.health>0)||o.self.freeInventorySlots===0)return inactive;
      const d=distance(last.position,p);
      if(d>192||o.self.health<6||o.self.onGround===false)return inactive;
      if(o.self.health<10&&o.entities?.some(e=>e.hostile&&point(e.position)&&distance(e.position,p)<12))return inactive;
      const seen=(o.drops||[]).filter(e=>point(e.position)&&typeof e.item==='string');
      let drops=seen.filter(e=>distance(e.position,last.position)<=14);
      const end=o.dimension==='minecraft:the_end';
      const rank=id=>end?(/:water_bucket$/.test(id)?6:/_chestplate|_leggings|_helmet|_boots|_sword/.test(id)?5:
        /_axe$|cooked_|bread|baked_potato|golden_apple|golden_carrot/.test(id)?4:
        /shield|_pickaxe|:bow$|:arrow$|:(?:chicken|porkchop|mutton|beef|rabbit)$/.test(id)?3:1):value(id);
      // Successive knockbacks can leave a third pile between remembered
      // sites. Only divert for observed missing armour in a solo End.
      const solo=end&&!o.entities?.some(e=>e.kind==='player');
      if(solo&&o.equipment){
        const slots={helmet:'head',chestplate:'chest',leggings:'legs',boots:'feet'};
        const armour=seen.filter(e=>{
          const slot=slots[/^minecraft:(?:iron|diamond|netherite)_(helmet|chestplate|leggings|boots)$/.exec(e.item)?.[1]];
          return slot&&!o.equipment[slot]&&!o.inventory?.[e.item]&&distance(p,e.position)<128&&
            (blocked.get(String(e.id))??0)<=now;
        });
        if(armour.length&&armour.some(e=>distance(e.position,p)<10||seen.some(other=>other!==e&&
            rank(other.item)>=3&&distance(other.position,e.position)<12)))drops=armour;
      }
      // A knockback death can split the equipment across two sites.
      // Replaceable leftovers must not delay the second retrieval.
      if(end&&pending?.dimension===last.dimension&&drops.length&&drops.every(e=>rank(e.item)===1)&&
         (d<14||solo&&seen.some(e=>distance(e.position,pending.position)<=14&&rank(e.item)>1))){
        advance();
        return reactor.react(o);
      }
      if(end&&o.self.health<=12&&o.entities?.some(e=>e.name==='ender_dragon'&&e.health!==0))
        drops=drops.filter(e=>rank(e.item)>1);
      // Picking up one arrow must not cancel recovery of the sword and
      // armour. Keep evasive actions and urgent self-care above this trip.
      const choose=(action,reason)=>{selected=action;return {priority:end&&(!best||rank(best.item)>1)?125:83,action,reason}};
      const best=drops.filter(e=>(blocked.get(String(e.id))??0)<=now)
        .sort((a,b)=>rank(b.item)-rank(a.item)||distance(a.position,p)-distance(b.position,p))[0];
      if(best&&distance(p,best.position)<=10){
        emptySince=0;
        return choose({skill:'collect',args:{entityId:best.id,item:best.item,origin:best.position,timeoutMs:6000}},
          'Recover observed supplies near the last death.');
      }
      if(!drops.length&&(d<6||emptySince)){
        emptySince||=now;
        if(now-emptySince>3000)advance();
        return inactive;
      }
      if(!best&&drops.length)return inactive;
      const target=best?.position??last.position;
      const [dx,dz]=[[0,0],[2,0],[0,2],[-2,0],[0,-2],[3,3],[-3,-3],[0,0]][attempt];
      const goal={x:Math.floor(target.x)+dx,y:Math.floor(target.y),z:Math.floor(target.z)+dz};
      const walk={bridge:false,excavate:false,sprintJump:false,maxDrop:3};
      // A long detour from the arrival platform can exhaust the movement
      // deadline. Stop periodically to observe drops and the dragon again.
      if(end&&distance(p,goal)>40&&client.world?.blockAt){
        const start={x:Math.floor(p.x),y:Math.floor(p.y),z:Math.floor(p.z)};
        const route=planRoute({start,goal,getBlock:q=>client.world.blockAt(q),range:attempt?3:2,
          maxNodes:1800,maxDistance:128,maxDrop:3,allowPartial:true});
        if(route.status==='planned'&&route.steps.length){
          const next=route.steps[Math.min(17,route.steps.length-1)].position;
          if(!route.partial||distance(next,goal)<distance(start,goal)-3)
            return choose({skill:'navigate',args:{...next,range:0,...walk}},
              'Recheck the surviving equipment after a short supported crossing.');
        }
      }
      return choose({skill:'navigate',args:{...goal,range:attempt?3:2,...walk}},
        'Return to the last observed death site before the drops expire.');
    },
    snapshot:()=>last&&structuredClone(pending?{...last,pending}:last),
    attach(core){
      let active=null;
      const death=()=>note({position:client.state.position,dimension:client.state.dimension,at:clock()});
      const start=e=>{active=e.id===reactor.id?e.action??selected:null};
      const finish=e=>{
        if(e.rule===reactor.id&&active&&e.outcome==='failure'){
          if(active.skill==='navigate')attempt++;
          else{
            blocked.set(String(active.args.entityId),clock()+4000);
            if(blocked.size>128)blocked.delete(blocked.keys().next().value);
          }
        }
        active=null;
      };
      client.on('death',death);core.on('action:start',start);core.on('action:finish',finish);
      return ()=>{client.off('death',death);core.off('action:start',start);core.off('action:finish',finish)};
    }};
  return reactor;
}
