import {isFullBlock} from './navigation.js';

// Opt-in for dedicated expedition bots. Only ordinary spoil in the main
// inventory is eligible. Never touch equipment, named stacks, ores or tools.
const reserves=Object.freeze({cobblestone:144,cobbled_deepslate:64,dirt:32,
  granite:0,diorite:0,andesite:0,tuff:0,clay_ball:0,netherrack:0,moss_block:0});
const modified=s=>s.raw?.components?.length||s.raw?.removeComponents?.length||s.raw?.nbtData;
export function createMiningSpoilReactor({client,clock=Date.now,targets={},survey=false}){
  const limits=survey?{...reserves,snowball:48}:reserves;
  const attempts=new Map();
  let next=0;
  const idle={action:null,reason:'No excess mining spoil to set down.'};
  return {id:'overmind:spoil',apiVersion:1,react(o){
    const state=client.state,inv=client.inventory;
    if(clock()<next)return {action:null,reason:'Wait before setting down another stack.'};
    if(o.dimension!=='minecraft:overworld'||!(o.self?.health>0)||!state?.onGround)
      return {action:null,reason:'Only sort supplies on solid ground in the Overworld.'};
    const p=o.self?.position;
    const near=e=>Number.isFinite(e.distance)?e.distance<=12:!p||!e.position||
      Math.hypot(e.position.x-p.x,e.position.y-p.y,e.position.z-p.z)<=12;
    if(o.entities?.some(e=>e.hostile&&e.visible!==false&&near(e)))
      return {action:null,reason:'Defer sorting while a hostile mob is nearby.'};
    const free=inv?.slots.slice(9,45).filter(s=>!s).length;
    if(!inv||client.containers?.current||inv.cursor||free>4)
      return {action:null,reason:'Inventory has space or an interaction is in progress.'};
    if(free&&p&&client.world?.blockAt){
      const x=Math.floor(p.x),y=Math.floor(p.y),z=Math.floor(p.z);
      const closed=(dx,dy,dz)=>isFullBlock(client.world.blockAt({x:x+dx,y:y+dy,z:z+dz}));
      if(closed(0,2,0)&&[[1,0],[-1,0],[0,1],[0,-1]].every(([dx,dz])=>closed(dx,0,dz)&&closed(dx,1,dz)))
        return {action:null,reason:'Wait until the shelter opens before setting down surplus blocks.'};
    }
    const items=inv.items();
    const packed=survey&&free<=2&&items.reduce((n,s)=>n+(s.slot>=9&&s.slot<=44&&
      s.name==='cobblestone'&&!modified(s)?s.count:0),0)>=reserves.cobblestone;
    const choices=Object.entries(limits).flatMap(([name,reserve])=>{
      const backup=packed&&(name==='dirt'||name==='cobbled_deepslate');
      const item='minecraft:'+name,keep=Math.max(backup?0:reserve,targets[item]||0,targets[name]||0);
      // In tight shafts the dropped stack can bounce back almost at
      // once. Try a different material until we leave the pickup area.
      const last=attempts.get(item);
      const batch=free>=2&&(name==='cobblestone'||name==='cobbled_deepslate');
      if(last&&p&&last.until>clock()&&(last.total===inv.count(name)||batch&&inv.count(name)>last.total)&&
        Math.hypot(p.x-last.x,p.y-last.y,p.z-last.z)<4)return [];
      const stacks=items.filter(s=>s.name===name&&s.slot>=9&&s.slot<=44);
      // Do not rely on named stacks to meet the reserve. Leave the whole
      // material alone if any stack carries custom or uncertain metadata.
      if(stacks.some(modified))return [];
      const surplus=inv.count(name)-keep;
      // Prefer stable, full stacks. Incoming drops accumulate in the first
      // partial stack while a slot swap is in flight.
      const stack=stacks.filter(s=>Number.isInteger(s.count)&&s.count>=1&&s.count<=64&&s.count<=surplus)
        .sort((a,b)=>b.count-a.count)[0];
      // Keep one partial stack open for the next few staircase cuts.
      // With only one slot left even a small stack is worth releasing.
      if(!stack||batch&&stack.count<16)return [];
      const cost=backup&&inv.count(name)-stack.count<reserve?(name==='dirt'?1:2):0;
      return [{item,count:stack.count,keep,slot:stack.slot,cost}];
    }).sort((a,b)=>a.cost-b.cost||b.count-a.count);
    if(!choices.length)return idle;
    next=clock()+2500;
    const {item,count,keep,slot}=choices[0];
    if(p)attempts.set(item,{x:p.x,y:p.y,z:p.z,total:inv.count(item.slice(10)),until:clock()+30000});
    return {priority:89,action:{skill:'drop',args:{item,count,spoilSlot:slot,keep}},
      reason:'Free a slot for expedition supplies by setting down surplus mining spoil.'};
  }};
}
