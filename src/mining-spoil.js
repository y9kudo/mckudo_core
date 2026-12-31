// Opt-in for dedicated expedition bots. Only ordinary spoil in the main
// inventory is eligible. Never touch equipment, named stacks, ores or tools.
const reserves=Object.freeze({cobblestone:144,cobbled_deepslate:64,dirt:32,
  granite:0,diorite:0,andesite:0,tuff:0,clay_ball:0,netherrack:0,moss_block:0});
export function createMiningSpoilReactor({client,clock=Date.now,targets={},survey=false}){
  const limits=survey?{...reserves,snowball:48}:reserves;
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
    if(!inv||client.containers?.current||inv.cursor||inv.slots.slice(9,45).filter(s=>!s).length>4)
      return {action:null,reason:'Inventory has space or an interaction is in progress.'};
    const items=inv.items();
    const choices=Object.entries(limits).flatMap(([name,reserve])=>{
      const item='minecraft:'+name,keep=Math.max(reserve,targets[item]||0);
      const stacks=items.filter(s=>s.name===name&&s.slot>=9&&s.slot<=44);
      // Do not rely on named stacks to meet the reserve. Leave the whole
      // material alone if any stack carries custom or uncertain metadata.
      if(stacks.some(s=>s.raw?.components?.length||s.raw?.removeComponents?.length||s.raw?.nbtData))return [];
      const surplus=inv.count(name)-keep;
      // Prefer stable, full stacks. Incoming drops accumulate in the first
      // partial stack while a slot swap is in flight.
      const stack=stacks.filter(s=>Number.isInteger(s.count)&&s.count>=1&&s.count<=64&&s.count<=surplus)
        .sort((a,b)=>b.count-a.count)[0];
      if(!stack)return [];
      return [{item,count:stack.count,keep,slot:stack.slot}];
    }).sort((a,b)=>b.count-a.count);
    if(!choices.length)return idle;
    next=clock()+2500;
    const {item,count,keep,slot}=choices[0];
    return {priority:89,action:{skill:'drop',args:{item,count,spoilSlot:slot,keep}},
      reason:'Free a slot for expedition supplies by setting down surplus mining spoil.'};
  }};
}
