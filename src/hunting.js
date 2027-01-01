import {nearestBed} from './rest-policy.js';
const colors=['white','orange','magenta','light_blue','yellow','lime','pink','gray','light_gray','cyan','purple','blue','brown','green','red','black'];
export function bedWoolPlan(o){
  const inv=o.inventory??{};
  if(Object.entries(inv).some(([n,c])=>c>0&&n.endsWith('_bed'))||nearestBed(o))return null;
  const stock=colors.map(c=>inv['minecraft:'+c+'_wool']||0),count=Math.max(...stock);
  if(count>=3)return null;
  return {count,colors:colors.filter((c,i)=>stock[i]===count),
    matches:e=>e.name==='sheep'&&e.sheared===false&&Number.isInteger(e.woolColor)&&stock[e.woolColor]===count};
}
const drops={cow:['beef','leather'],mooshroom:['beef','leather'],pig:['porkchop'],sheep:['mutton'],chicken:['chicken','feather'],rabbit:['rabbit','rabbit_hide']};
/** Hunt observed adults only while there is a resource/food deficit. Drops remain server-owned. */
export function createHuntingReactor({targets={leather:4},foodReserve=6,projectileReserve=0,radius=24,prepareWool=true,reserveRequiresTools=true,maxPursuitMs=15000,clock=Date.now}={}){
  if(!Number.isInteger(projectileReserve)||projectileReserve<0||projectileReserve>256)throw new Error('projectileReserve: 0–256.');
  if(!Number.isInteger(foodReserve)||foodReserve<0||foodReserve>64||!Number.isFinite(radius)||radius<1||radius>32||!targets||Object.entries(targets).some(([n,c])=>!(/^(minecraft:)?[a-z0-9_]+$/).test(n)||!Number.isInteger(c)||c<0||c>256))throw new Error("Wrong hunting parameters.");
  if(!Number.isInteger(maxPursuitMs)||maxPursuitMs<2000||maxPursuitMs>60000)throw new Error('maxPursuitMs: 2000–60000.');
  if(typeof reserveRequiresTools!=='boolean')throw new Error("reserveRequiresTools: true or false.");
  const blocked=new Map();let selected=null,pursuit=null;
  const reactor={id:'overmind:hunting',apiVersion:1,react(o){
    selected=null;for(const [id,until]of blocked)if(until<=clock())blocked.delete(id);
    if(!o.self?.position||o.self.health<=8||o.self.freeInventorySlots===0)return {action:null,reason:"Hunting isn't safe right now."};
    const inv=o.inventory||{},count=n=>inv['minecraft:'+n]||0,needed=Object.entries(targets).filter(([n,c])=>count(n.replace(/^minecraft:/,''))<c).map(([n])=>n.replace(/^minecraft:/,''));
    const food=Object.entries(inv).reduce((sum,[n,c])=>sum+(/^(minecraft:)?(cooked_.*|beef|porkchop|mutton|chicken|rabbit|bread|apple)$/.test(n)?c:0),0);
    const hasTool=Object.entries(inv).some(([n,c])=>c>0&&/_(sword|axe|pickaxe)$/.test(n));
    const huntForReserve=!reserveRequiresTools||hasTool||(o.self.food??20)<14;
    // Feathers are inputs, not ammunition. Limit the hunt to the number
    // of four-arrow batches still needed, even before finding bow string.
    if(hasTool&&count('arrow')+count('snowball')+4*count('feather')<projectileReserve)needed.push('feather');
    if(food<foodReserve&&huntForReserve)needed.push('beef','porkchop','mutton','chicken','rabbit');
    const wool=prepareWool&&bedWoolPlan(o);
    if(wool)needed.push(...wool.colors.map(color=>color+'_wool'));
    const candidates=(o.entities||[]).filter(e=>e.kind!=='player'&&e.visible!==false&&!e.isBaby&&!e.named&&e.position&&drops[e.name]).map(e=>({...e,d:Math.hypot(e.position.x-o.self.position.x,e.position.y-o.self.position.y,e.position.z-o.self.position.z),outputs:[...drops[e.name],...(e.name==='sheep'&&!e.sheared&&Number.isInteger(e.woolColor)?[colors[e.woolColor]+'_wool']:[])]})).filter(e=>e.d<=radius&&e.outputs.some(n=>needed.includes(n))).sort((a,b)=>(a.d-(a.onScreen&&a.visible===true?1.5:0))-(b.d-(b.onScreen&&b.visible===true?1.5:0)));
    if(pursuit&&clock()-pursuit.since>=maxPursuitMs){blocked.set(pursuit.id,clock()+15000);pursuit=null;if(blocked.size>128)blocked.delete(blocked.keys().next().value);}
    const prey=candidates.find(e=>!blocked.has(String(e.id)));
    if(!prey)return {action:null,reason:"No shortage or suitable observed animals."};
    selected=String(prey.id);
    if(pursuit?.id!==selected)pursuit={id:selected,since:clock()};
    const action=prey.d>2.8?{skill:'navigate',args:{x:Math.floor(prey.position.x),y:Math.floor(prey.position.y),z:Math.floor(prey.position.z),range:1,bridge:false,sprintJump:false}}:{skill:'combat',args:{entityId:prey.id,maxDistance:radius,durationMs:600}};
    return {priority:40,action,reason:`To obtain the necessary resources: ${prey.outputs.filter(n=>needed.includes(n)).join(', ')}.`};
  },attach(core){
    let active=null;
    const start=e=>{if(e.id===reactor.id)active=selected;};
    const finish=e=>{if(e.rule!==reactor.id)return;if(e.outcome==='failure'&&active){blocked.set(active,clock()+10000);if(blocked.size>128)blocked.delete(blocked.keys().next().value);}active=null;};
    core.on('action:start',start);core.on('action:finish',finish);return()=>{core.off('action:start',start);core.off('action:finish',finish);};
  }};return reactor;
}
