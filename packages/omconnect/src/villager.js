import {readSlot} from './inventory.js';
import {traceVisibility} from './visibility.js';
import {click,closeMenu,menu} from './crafting.js';

const name=s=>typeof s==='string'?s.replace(/^minecraft:/,''):'';
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);

export function chooseOffer(trades,registry,{pay,receive,maxCost,minOutput=1}){
  const from=name(pay),to=name(receive);
  if(!registry.itemsByName[from]||!registry.itemsByName[to]||from===to||
    !Number.isInteger(maxCost)||maxCost<1||maxCost>64||!Number.isInteger(minOutput)||minOutput<1||minOutput>64)
    throw new Error('An exact item pair, maximum payment and minimum output are required.');
  const offers=[];
  for(const [index,t] of trades.entries()){
    if(!t||t.tradeDisabled||t.nbTradeUses>=t.maximumNbTradeUses||t.inputItem2?.itemCount||t.inputItem1?.components?.length)continue;
    const input=readSlot(t.inputItem1,registry),output=readSlot(t.outputItem,registry);
    if(input?.name!==from||output?.name!==to||!Number.isInteger(output.count)||output.count<minOutput)continue;
    const extra=Math.max(0,Math.floor(input.count*(t.demand??0)*(t.priceMultiplier??0)));
    const cost=Math.min(registry.itemsByName[from].stackSize,Math.max(1,input.count+extra+(t.specialPrice??0)));
    if(!Number.isInteger(cost)||cost>maxCost)continue;
    offers.push({index,cost,from,to,count:output.count});
  }
  return offers.sort((a,b)=>a.cost/a.count-b.cost/b.count||a.index-b.index)[0]??null;
}

/** One exchange using a live villager menu. Never shift-click the result:
 * quick-move would buy repeatedly until the entire payment stack is gone. */
export async function tradeVillager(c,args,signal){
  signal.throwIfAborted();
  const target=c.entities.get(Number(args.entityId));
  if(target?.name!=='villager'||target.metadata?.baby===true||target.metadata?.is_baby===true||
    c.state.dimension!=='minecraft:overworld'||c.state.health<=8||c.state.status!=='ready'||
    c.inventory.cursor||c.containers.current||c.containerRequest)throw new Error('A nearby adult villager and a free inventory cursor are required.');
  chooseOffer([],c.registry,args);
  const aim={...target.position,y:target.position.y+1};
  const visible=()=>c.entities.get(Number(args.entityId))===target&&distance(c.state.position,target.position)<3.2&&
    traceVisibility({origin:{...c.state.position,y:c.state.position.y+1.62},target:aim,getBlock:p=>c.world.blockAt(p),maxDistance:5}).visible;
  if(!visible())throw new Error('Villager is out of reach or obstructed.');
  c.stopMovement();c.lookAt(aim);await c.waitForLook?.({signal});
  if(!visible()||c.containers.current||c.inventory.cursor)throw new Error('Villager or menu changed during approach.');
  c.containerRequest=true;let window;
  try{
    c.write('use_entity',{target:Number(target.id),mouse:0,hand:0,sneaking:false});
    await c.waitFor(()=>c.containers.current?.ready&&Array.isArray(c.containers.current.offers),
      {signal,event:'container',timeoutMs:3000});
    window=c.containers.current;
    if(window.storageSlots!==3||window.slots.slice(0,3).some(Boolean))throw new Error('Unexpected merchant window contents.');
    const offer=chooseOffer(window.offers,c.registry,args);
    if(!offer)throw new Error('No matching villager offer at the requested price.');
    const {index,cost,from,to,count}=offer;
    const before=c.inventory.count(from),stock=c.inventory.count(to);
    if(before<cost||!c.inventory.slots.slice(9,45).includes(null))throw new Error('Insufficient payment or space for the purchase.');
    const m=menu(c,window);
    c.write('select_trade',{slot:index});
    await c.waitFor(()=>m.slots()[2]?.name===to&&m.slots()[2]?.count===count&&m.slots()[0]?.name===from&&
      m.slots()[0].count>=cost&&!m.slots()[1]&&!c.inventory.cursor,{event:m.event,signal,timeoutMs:3000});
    const loaded=m.slots()[0].count;
    const confirmed=chooseOffer(window.offers,c.registry,args);
    if(confirmed?.index!==index||confirmed.cost!==cost||confirmed.count!==count)throw new Error('Offer changed before confirmation.');
    await click(c,m,2,0,0,signal,()=>c.inventory.cursor?.name===to&&c.inventory.cursor.count===count&&
      (m.slots()[0]?.count??0)===loaded-cost);
    const empty=m.slots().findIndex((v,i)=>i>=m.playerStart&&!v);
    if(empty<0)throw new Error('Inventory filled during the exchange.');
    await click(c,m,empty,0,0,signal,()=>!c.inventory.cursor&&m.slots()[empty]?.name===to&&m.slots()[empty].count===count);
    await closeMenu(c,window,signal);window=null;
    if(c.inventory.count(from)!==before-cost||c.inventory.count(to)!==stock+count)throw new Error('Missing server confirmation for the trade.');
    return {ok:true,serverConfirmed:true,paid:cost,received:count,item:'minecraft:'+to};
  }finally{
    if(window&&window===c.containers.current)await closeMenu(c,window,signal);
    else if(!window&&c.containerRequest&&c.containers.current?.offers)await closeMenu(c,c.containers.current,signal);
    c.containerRequest=false;
  }
}
