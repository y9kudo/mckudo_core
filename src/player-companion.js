import { parseCompanionMessage, shortId, offerFor, needFor, label, amount, supplies, acceptsGift, matchesSupply, supplyTargets, quantityFor, needTopic } from './companion-resources.js';
import { createCompanionChat, createTravelConversation, playerText } from './companion-chat.js';
import { canSee, cell, distance, nextLeg, harvestPlan, handoffLeg, material, safeToHarvest } from './companion-path.js';
import { handoffTarget } from '../packages/omconnect/src/handoff.js';
import { clearFollowLane } from '../packages/omconnect/src/follow-player.js';

const own = (inv,item)=>inv['minecraft:'+item]??0;
const add = (counts,item,n)=>{const id='minecraft:'+item;counts[id]=(counts[id]??0)+n;};
const modes=['solo','follow','stay'];
const validName=name=>typeof name==='string'&&/^[a-zA-Z0-9_]{1,16}$/.test(name);
const validUuid=id=>typeof id==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id);
const key=p=>[p.x,p.y,p.z].join(',');
const wait=reason=>({priority:400,action:{skill:'wait',args:{durationMs:220}},reason});
const decision=(action,reason)=>({priority:400,action,reason,timeoutMs:action.skill==='drop'?20000:8000});

/** One player, one OMConnect client and one scheduler. Solo objectives stay paused in follow and stay. */
export function createPlayerCompanion({client,player,uuid,start='solo',clock=Date.now,random=Math.random,getTargets=()=>({})}={}){
  if(!client?.players||!('inventory' in client)||!validName(player)||player.toLowerCase()===client.options?.username?.toLowerCase())
    throw new TypeError('A companion needs OMConnect and a different Minecraft player name.');
  if(uuid!==undefined&&!validUuid(uuid)||!modes.includes(start)||[clock,random,getTargets].some(f=>typeof f!=='function'))
    throw new TypeError('Invalid companion UUID, start mode or callback.');
  let mode=start,pinned=uuid?.toLowerCase()??null,attached=false,wire=null,request=null,gift=null,meeting=null;
  let lost=false,retryAt=0,blocked=0,legs=0,lease,leaseUntil=0,proposed=null,executing=null;
  let used=start!=='solo';
  let core=null,steerAfter=0;
  const direct=client.describe?.().skills?.includes('followPlayer');
  let generation=0,seen=false,harvest=null,mutedDrop=null,lastDimension;
  const given={},received={},drops=new Map(),avoid=new Set();
  const directory=()=>client.players.snapshot();
  function identity(){
    const matches=directory().filter(p=>p.listed!==false&&p.username?.toLowerCase()===player.toLowerCase()&&validUuid(p.uuid));
    if(matches.length!==1)return null;
    if(!pinned)pinned=matches[0].uuid.toLowerCase();
    return matches[0].uuid.toLowerCase()===pinned?matches[0]:null;
  }
  const online=()=>!!identity();
  function partner(){
    const row=identity(),e=row&&client.players.entity(row.uuid);
    return e?.position&&e.gameMode!==3&&e.uuid.toLowerCase()===pinned?e:null;
  }
  const inventory=()=>client.inventory.snapshot();
  const targets=()=>supplyTargets(client,getTargets()??{});
  const chat=createCompanionChat({client,player,random,clock,online});
  const conversation=createTravelConversation(chat,clock);
  const {say,hint}=chat;
  const stopLooking=()=>{lease?.stop();lease=null;leaseUntil=0;};
  const active=()=>mode!=='solo';
  function interrupt(reason){
    const id=executing?reactor.id:core?.snapshot().decision?.id;
    if(!core?.cancelAction(id))client.pending?.abort?.abort(new Error(reason));
  }
  function cancel(reason){
    if(executing&&client.pending?.skill===executing.action.skill)interrupt(reason);
    generation++;request=gift=meeting=harvest=proposed=null;retryAt=blocked=0;
    drops.clear();avoid.clear();chat.clear();
  }
  function setMode(value){
    if(!modes.includes(value))throw new TypeError('Expected solo, follow or stay.');
    cancel('Companion mode changed.');
    if(value!=='solo'&&mode==='solo'&&client.pending?.priority<400&&['navigate','goto','wait','collect'].includes(client.pending.skill))
      interrupt('The player requested company.');
    mode=value;used||=active();lost=false;seen=false;stopLooking();conversation.reset();
  }
  function location(){
    const p=cell(client.state.position);
    const others=directory().some(row=>row.listed!==false&&row.uuid?.toLowerCase()!==pinned&&
      row.username?.toLowerCase()!==client.options.username.toLowerCase());
    if(others){say('private');return;}
    const dimension=shortId(client.state.dimension).replaceAll('_',' ');
    say('location',{where:[p.x,p.y,p.z].join(' ')+' ('+dimension+')'});
  }
  function onMessage(packet){
    if(!validUuid(packet?.sender)||!online()||packet.sender.toLowerCase()!==pinned||client.state.status!=='ready')return;
    const intent=parseCompanionMessage(playerText(packet),client.options.username);
    if(!intent)return;
    const {kind}=intent;
    if(modes.includes(kind)){
      setMode(kind);say(kind==='follow'&&!partner()?'lost':kind);return;
    }
    if(kind==='meet'){
      if(distance(client.state.position,intent.position)>128){say('far');return;}
      setMode('follow');
      meeting={position:intent.position,dimension:client.state.dimension,until:clock()+90000};
      say('meet');return;
    }
    if(kind==='quiet'||kind==='talk'){chat.mute(kind==='quiet');return;}
    if(['hello','help','joke','thanks','advice'].includes(kind)){say(kind);return;}
    if(kind==='status'){
      say('status',{hp:Math.ceil(client.state.health),food:client.state.food,
        mode:mode==='solo'?'on my expedition':mode==='stay'?'holding position':request?.kind==='gather'?'gathering supplies':'following you'});
      return;
    }
    if(kind==='location'){location();return;}
    if(kind==='distance'){
      const other=partner();
      if(!other){say('lost');return;}
      const n=Math.round(distance(client.state.position,other.position));
      say('distance',{gap:n===1?'one block':n+' blocks'});return;
    }
    if(kind==='time'){
      const ticks=client.time?.timeOfDay;
      if(!Number.isFinite(ticks)){say('noClock');return;}
      const minutes=Math.floor(((ticks+6000)%24000)*60/1000);
      const time=[Math.floor(minutes/60),minutes%60].map(n=>String(n).padStart(2,'0')).join(':');
      say(ticks<12500||ticks>23500?'dayTime':'nightTime',{time});return;
    }
    if(!active()){say('help');return;}
    const inv=inventory(),goals=targets();
    if(kind==='cancel'){cancel('Supply request canceled.');say('cancel');return;}
    if(kind==='danger'){say('guard');return;}
    if(kind==='need'){
      const need=needFor(inv,goals);
      say(need?needTopic(need.item):'ready',need??{});
      return;
    }
    if(kind==='count'){
      const count=quantityFor(inv,intent.item);
      if(count)say('count',{item:intent.item,count});
      else say('none',{item:label(intent.item)});
      return;
    }
    if(kind==='stock'){
      const stock=supplies(inv,goals,client.inventory.items()).map(amount);
      say(stock.length?'stock':'empty',{stock:stock.join(', ')});return;
    }
    if(kind==='gift'){
      const existing=new Set([...client.entities.values()].filter(e=>e.name==='item').map(e=>String(e.id)));
      gift={item:intent.item??null,until:clock()+45000,existing};
      say('gift');return;
    }
    if(kind==='give'||kind==='gather'){
      if(executing?.action.skill==='drop')return;
      cancel('Replaced the supply request.');
      if(kind==='gather'&&mode==='stay'){say('help');return;}
      const offer=offerFor(inv,intent.item,intent.count,goals,client.inventory.items());
      if(kind==='give'&&!offer){say('low',{item:label(intent.item)});return;}
      request={...intent,until:clock()+(kind==='gather'?120000:60000),attempts:0,misses:0};
      if(kind==='gather'&&(!offer||offer.count<intent.count))say('gather',intent);
      else say('offer',offer);
      return;
    }
    say('unknown');
  }
  const requestedItem=()=>gift?gift.item:needFor(inventory(),targets())?.item;
  const desired=(item,id)=>acceptsGift(item)&&(gift&&!gift.item||matchesSupply(item,requestedItem()))&&
      !(mutedDrop?.item===item&&clock()<mutedDrop.until&&(!gift||gift.existing.has(String(id))))&&
      !(harvest?.item===item||request&&matchesSupply(item,request.item));
  function onDrop(entity){
    if(!active()||!entity?.item||!entity.position||!client.state.position)return;
    const item=shortId(entity.item.item??entity.item.name??'');
    const id=String(entity.id),other=partner();
    if(!other||!desired(item,id)||distance(entity.position,other.position)>4.5||distance(entity.position,client.state.position)>6)return;
    if(!drops.has(id)){
      if(drops.size>=24)drops.delete(drops.keys().next().value);
      drops.set(id,{item,before:client.inventory.count(item),at:clock(),collected:0});
    }
  }
  function onCollect({id,own:mine,count}){
    const drop=drops.get(String(id));
    if(mine&&drop&&Number.isSafeInteger(count)&&count>0)drop.collected=count;
  }
  function checkPickups(inv){
    const now=clock();
    if(gift?.until<now)gift=null;
    for(const [id,d] of drops){
      if(now-d.at>12000){drops.delete(id);continue;}
      if(!d.collected)continue;
      const count=Math.min(d.collected,own(inv,d.item)-d.before);
      if(count<=0)continue;
      add(received,d.item,count);
      drops.delete(id);
      for(const rest of drops.values())if(rest.item===d.item)rest.before=Math.max(rest.before,d.before+count);
      gift=null;
      say('received',{item:d.item,count},3);
    }
  }
  function pickup(o,other){
    for(const d of o.drops??[]){
      if(!d.position||!d.item)continue;
      const item=shortId(d.item);
      const mined=harvest?.item===item&&distance(d.position,harvest.position)<3;
      const offered=desired(item,d.id)&&distance(d.position,other.position)<4.5;
      if(!(mined||offered)||distance(d.position,o.self.position)>5.5||distance(d.position,other.position)>9)continue;
      if(o.self.freeInventorySlots===0&&!own(o.inventory,item)){hint('full');continue;}
      if(offered&&!drops.has(String(d.id)))onDrop({...d,item:{item:d.item}});
      if(mode==='stay'&&distance(d.position,o.self.position)>1.2)continue;
      return decision({skill:'collect',args:{item:'minecraft:'+item,entityId:String(d.id),
        origin:{...d.position},beforeCount:own(o.inventory,item),timeoutMs:3600}},
        mined?'Collect the observed harvest.':'Pick up supplies offered beside the partner.');
    }
    return null;
  }
  function transfer(o,other){
    const inv=o.inventory,now=clock();
    const offer=offerFor(inv,request.item,request.count,targets(),client.inventory.items());
    const gathering=request.kind==='gather';
    if(request.attempts>=64||request.misses>=4){
      if(gathering&&offer){request.kind='give';request.until=now+30000;request.attempts=request.misses=0;}
      else {say(gathering?'noSource':'cancel',request);request=harvest=null;return null;}
    }
    if(request.kind==='gather'&&(!offer||offer.count<request.count)){
      if(harvest&&now<harvest.until&&own(inv,harvest.item)<=harvest.before)return wait('Wait for the mined drop.');
      harvest=null;
      if(now<retryAt)return wait('Check the next resource after a short pause.');
      const action=harvestPlan(client,o,other,request.item,avoid);
      if(action)return decision(action,'Collect a nearby material requested by the partner.');
      request.misses++;retryAt=now+1800;
      return wait('Look for safe exposed resources near the partner.');
    }
    if(!offer){say('low',{item:label(request.item)});request=null;return null;}
    if(!handoffTarget(client,pinned)){
      if(mode==='follow'&&now>=retryAt){
        const leg=handoffLeg(client,other);
        if(leg)return decision(leg,'Walk to a clear handoff position on level ground.');
      }
      hint('closer',{item:label(offer.item)},25000);
      return null;
    }
    return decision({skill:'drop',args:{item:'minecraft:'+offer.item,count:offer.count,keep:offer.keep,recipient:pinned}},
      'Pass surplus supplies to the visible partner.');
  }
  function walk(destination,range){
    if(clock()<retryAt)return wait('Wait for the route to change.');
    const action=nextLeg(client,destination,range);
    if(action)return decision(action,'Follow the partner along a short, supported walking route.');
    retryAt=clock()+Math.min(5000,800*++blocked);
    if(blocked>=2)hint('blocked',{},45000,true);
    return wait('No safe walking route to the partner.');
  }
  function plan(o){
    chat.flush();
    if(!active())return {action:null,reason:'The expedition is running solo.'};
    const self=o.self,now=clock(),other=partner();
    if(!self?.position||self.health<=0)return wait('Await a live position.');
    if(lastDimension&&lastDimension!==o.dimension)cancel('The dimension changed.');
    lastDimension=o.dimension;
    if(request&&now>=request.until){
      say(request.kind==='gather'?'noSource':'cancel',request);
      request=harvest=null;avoid.clear();retryAt=0;
    }
    if(!other){
      stopLooking();
      if(!online()){
        if(request||gift||meeting)cancel('The partner left the server.');
        lost=true;
        return wait('The partner is offline.');
      }
      if(meeting?.dimension===o.dimension&&meeting.until>now&&distance(meeting.position,self.position)>3&&self.onGround)
        return walk(meeting.position,1);
      meeting=null;lost=true;
      hint('lost',{},75000,true);
      return wait('No observed partner position in this dimension.');
    }
    if(lost)hint('back',{},45000,true);
    lost=false;seen=true;meeting=null;
    const separation=distance(self.position,other.position);
    const hostile=o.entities?.find(e=>e.kind!=='player'&&e.hostile&&e.position&&e.visible!==false&&distance(e.position,self.position)<10);
    const need=needFor(o.inventory,targets());
    conversation.observe(o,hostile,need);
    checkPickups(o.inventory);
    if(!self.onGround||self.sleeping||hostile||self.health<=8)return wait('Leave room for combat and recovery.');
    if(now<leaseUntil&&separation>6)stopLooking();
    if(separation<5&&now>=leaseUntil&&client.watchPlayer){
      stopLooking();
      lease=client.watchPlayer(player,{durationMs:5000,maxDistance:6,priority:10});
      leaseUntil=now+5000;
    }
    if(separation<=(request?.kind==='gather'?9:6)){
      const pick=pickup(o,other);
      if(pick)return pick;
      if(request){
        const job=transfer(o,other);
        if(job)return job;
      }
    }
    if(mode==='stay')return wait('Hold the requested position.');
    const handing=!!request;
    if(direct&&now>=steerAfter&&separation>3.25&&!client.state.horizontalCollision&&
        clearFollowLane(client,other.position)&&canSee(client,other.position))
      return decision({skill:'followPlayer',args:{uuid:other.uuid,durationMs:3600}},'Match the moving partner on clear ground.');
    if(separation>(handing?3.5:4)||Math.abs(self.position.y-other.position.y)>1.6||
        (separation>=2&&!canSee(client,other.position)))
      return walk(other.position,handing||separation<=4?1:2);
    blocked=0;retryAt=0;
    return wait('Stay close without crowding the partner.');
  }
  const reactor={
    id:'overmind:companion',apiVersion:1,failureScope:'action',managesRetries:true,
    react(o){
      const result=plan(o);
      proposed={generation,action:result.action};
      return result;
    },
    beforeAction({action}){
      if(!active()||proposed?.generation!==generation||JSON.stringify(action)!==JSON.stringify(proposed.action))
        throw new Error('The companion request changed.');
      const other=partner(),args=action.args;
      if(action.skill!=='wait'&&!other&&!(meeting&&online()&&action.skill==='navigate'))
        throw new Error('The partner is no longer visible.');
      if(action.skill==='drop'){
        const current=request&&offerFor(inventory(),request.item,request.count,targets(),client.inventory.items());
        if(!current||current.count<args.count||current.item!==shortId(args.item)||!handoffTarget(client,pinned))
          throw new Error('The partner or the supplies changed before the handoff.');
        mutedDrop={item:current.item,until:clock()+30000};
      }
      if(action.skill==='dig'&&(!request||!safeToHarvest(client,other,cell(args),shortId(args.block))))
        throw new Error('Resource no longer safe to gather.');
      executing={action,before:inventory(),position:{...client.state.position},generation};
    },
    afterAction({result}){
      const job=executing;
      executing=null;
      if(!job)return;
      const {skill,args}=job.action,ok=result?.outcome==='success';
      if(skill==='drop'){
        const item=shortId(args.item),count=Math.min(args.count,own(job.before,item)-client.inventory.count(item));
        if(count>0)add(given,item,count);
        if(generation!==job.generation)return;
        // An interrupted toss may already have moved items. Never replay it automatically.
        request=harvest=null;
        say(ok&&count===args.count?'dropped':'failed',{item,count},3);
      }else if(generation===job.generation){
        if(skill==='followPlayer'){
          if(ok&&distance(job.position,client.state.position)>.25){legs++;blocked=0;retryAt=0;}
          else steerAfter=clock()+2000;
        }
        if(skill==='navigate'){
          if(ok){legs++;blocked=0;retryAt=0;}
          else{
            blocked++;retryAt=clock()+Math.min(5000,700*blocked);
            if(blocked>=2)hint('blocked',{},45000,true);
            if(request?.kind==='gather')request.misses++;
          }
        }
        if(skill==='dig'&&request){
          request.attempts++;
          if(ok){
            const item=material(shortId(args.block));
            harvest={position:cell(args),item,before:own(job.before,item),until:clock()+1700};
            request.misses=0;
          }else{avoid.add(key(args));request.misses++;retryAt=clock()+700;}
        }
        if(skill==='collect'&&!ok){
          drops.delete(String(args.entityId));harvest=null;
          if(request?.kind==='gather')request.misses++;
        }
      }
    }
  };
  function onReset(){cancel('The player respawned.');stopLooking();lost=false;}
  function onPhysics(){
    const action=executing?.action;
    if(!action||client.pending?.skill!==action.skill||client.pending?.signal?.aborted)return;
    if(!['dig','navigate','collect','drop'].includes(action.skill))return;
    const other=partner();
    if(!other&&!(meeting&&online()&&action.skill==='navigate'&&meeting.until>clock())){
      interrupt('The partner is no longer tracked.');return;
    }
    if(action.skill!=='dig')return;
    const p=action.args;
    if(distance(p,other.position)>10){interrupt('The partner left the work area.');return;}
    for(const e of client.entities.values()){
      const q=e.position;
      if(e.kind==='player'&&e.gameMode!==3&&q&&q.y>p.y&&Math.abs(q.x-p.x-.5)<.85&&Math.abs(q.z-p.z-.5)<.85){
        interrupt('A player stepped onto the block being mined.');return;
      }
    }
  }
  function bind(){
    if(wire===client.client)return;
    wire?.off('playerChat',onMessage);
    wire=client.client;
    wire?.on('playerChat',onMessage);
  }
  function attach(brain){
    if(brain)core=brain;
    if(!attached){
      client.on('ready',bind);client.once('end',detach);
      client.on('drop',onDrop);client.on('collect',onCollect);
      client.on('physics',onPhysics);
      client.on('death',onReset);client.on('respawnPacket',onReset);
      attached=true;
    }
    bind();
    return detach;
  }
  function detach(){
    wire?.off('playerChat',onMessage);wire=null;
    client.off('ready',bind);client.off('end',detach);
    client.off('drop',onDrop);client.off('collect',onCollect);
    client.off('physics',onPhysics);
    client.off('death',onReset);client.off('respawnPacket',onReset);
    attached=false;onReset();core=null;
  }
  function snapshot(){
    return {mode,used,player,uuid:pinned,attached,observed:active()&&seen&&!lost,legs,blocked,
      request:request?{kind:request.kind,item:request.item,count:request.count}:null,
      meeting:meeting?{...meeting.position}:null,given:{...given},received:{...received},...chat.snapshot()};
  }
  return {reactor,attach,detach,active,setMode,snapshot};
}
