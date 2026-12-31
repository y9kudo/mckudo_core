// Opt-in for a dedicated Survival world. Track the player's last observed
// death and walk back without editing terrain. Loot remains server-owned.
const point=p=>p&&['x','y','z'].every(k=>Number.isFinite(p[k]));
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
const value=id=>/obsidian|diamond|blaze_rod|ender_pearl|ender_eye/.test(id)?3:
  /_sword|shield|_helmet|_leggings|_boots|_chestplate|_pickaxe|bow|arrow|flint_and_steel/.test(id)?2:1;
export function createDeathRecovery({client,clock=Date.now,memory}){
  let last=null,pending=null,attempt=0,emptySince=0,selected=null;
  const blocked=new Map();
  function note(data){
    if(!point(data?.position)||typeof data.dimension!=='string'||!Number.isFinite(data.at))return;
    const {x,y,z}=data.position;
    const site={position:{x,y,z},dimension:data.dimension,at:data.at};
    // A death during the return should not erase the older, expiring site.
    if(last&&last.dimension===site.dimension&&site.at>=last.at&&site.at-last.at<=275000&&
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
      while(last&&(now<last.at||now-last.at>275000||attempt>=8))advance();
      if(!last||!point(p)||o.dimension!==last.dimension||!(o.self.health>0)||o.self.freeInventorySlots===0)return inactive;
      const d=distance(last.position,p);
      if(d>192||o.self.health<6||o.self.onGround===false)return inactive;
      if(o.self.health<10&&o.entities?.some(e=>e.hostile&&point(e.position)&&distance(e.position,p)<12))return inactive;
      const drops=(o.drops||[]).filter(e=>point(e.position)&&distance(e.position,last.position)<=14&&typeof e.item==='string');
      const choose=(action,reason)=>{selected=action;return {priority:83,action,reason}};
      const best=drops.filter(e=>(blocked.get(String(e.id))??0)<=now)
        .sort((a,b)=>value(b.item)-value(a.item)||distance(a.position,p)-distance(b.position,p))[0];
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
      return choose({skill:'navigate',args:{x:Math.floor(target.x)+dx,y:Math.floor(target.y),z:Math.floor(target.z)+dz,
        range:attempt?3:2,bridge:false,excavate:false,sprintJump:false,maxDrop:3}},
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
