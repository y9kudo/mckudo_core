import { createCompanionVoice } from './companion-speech.js';
import { amount, label, needTopic } from './companion-resources.js';
import { distance } from './companion-path.js';

// Earlier protocol versions can still identify the sender but send a translation component.
// Never search rendered system text, nicknames, decorations or clickable extras for instructions.
export function playerText(event){
  if(typeof event?.plainMessage==='string')return event.plainMessage;
  if(typeof event?.formattedMessage!=='string'||event.formattedMessage.length>2048)return null;
  try{
    const message=JSON.parse(event.formattedMessage);
    if(message?.translate!=='chat.type.text'||message.with?.length!==2)return null;
    const body=message.with[1];
    return typeof body==='string'?body:typeof body?.text==='string'&&!body.extra?body.text:null;
  }catch{return null;}
}

export function createCompanionChat({client,player,random,clock,online}){
  const voice=createCompanionVoice(random),cooldowns=new Map();
  let pending=null,quiet=false,next=-Infinity,lastSent=-Infinity,sent=0,errors=0;
  const flush=()=>{
    const now=clock();
    if(!pending||now<next)return;
    const turn=pending;
    pending=null;
    if(turn.until<now||!online()||quiet&&turn.kind!=='quiet'||client.state.status!=='ready')return;
    if(typeof client.client?.chat!=='function')return;
    if(turn.kind==='location'&&client.players.snapshot().some(row=>row.listed!==false&&
      ![player.toLowerCase(),client.options.username.toLowerCase()].includes(row.username?.toLowerCase())))return;
    const text=voice(turn.kind,{player,...turn.fields});
    if(!text||text.length>240||/[\x00-\x1f§]|^\/|undefined/.test(text))return;
    next=now+1800;
    try{
      client.client.chat(text);
      sent++;
      lastSent=now;
      cooldowns.set(turn.kind,now);
    }catch{errors++;}
  };
  const say=(kind,fields={},priority=2)=>{
    if(quiet&&kind!=='quiet'||!online())return;
    if(pending&&pending.priority>priority&&pending.until>=clock())return;
    if(fields.item&&fields.count)fields={qty:amount(fields),item:label(fields.item)};
    pending={kind,fields,priority,until:clock()+8000};
    flush();
  };
  const hint=(kind,fields={},cooldown=90000,urgent=false)=>{
    const now=clock();
    if(now-lastSent<(urgent?2500:28000)||now-(cooldowns.get(kind)??-Infinity)<cooldown)return false;
    say(kind,fields,1);
    return true;
  };
  return {say,hint,flush,clear:()=>{pending=null;},
    mute(value){pending=null;quiet=value;say(value?'quiet':'talk');},
    snapshot:()=>({quiet,sent,errors})};
}

/** Ambient lines correspond to observed changes. Idle time alone never generates filler. */
export function createTravelConversation(chat,clock){
  let previous=null,dimension,daylight,deep=false,walked=0,started=clock(),lastNeed=null;
  return {
    reset(){previous=null;dimension=daylight=undefined;deep=false;walked=0;started=clock();lastNeed=null;},
    observe(o,hostile,need){
      const {position,health}=o.self,d=o.dimension,now=clock();
      if(health<=9)chat.hint('hurt',{hp:Math.ceil(health)},45000,true);
      else if(hostile){
        const name=hostile.name?.replace(/^minecraft:/,'');
        const known=['creeper','skeleton','zombie','spider','cave_spider','enderman','witch','blaze','piglin','ghast',
          'wither_skeleton','drowned','stray','husk','pillager','phantom','slime','hoglin','magma_cube','silverfish'];
        const mob=known.includes(name)?(/^[aeiou]/.test(name)?'an ':'a ')+name.replaceAll('_',' '):'a hostile mob';
        chat.hint('danger',{mob},30000,true);
      }
      const time=o.time?.timeOfDay;
      const light=Number.isFinite(time)?time<12500||time>23500:undefined;
      if(dimension!==d){
        if(dimension&&d==='minecraft:the_nether')chat.hint('nether');
        if(dimension&&d==='minecraft:the_end')chat.hint('end');
        dimension=d;daylight=light;previous=null;deep=false;
      }
      if(d==='minecraft:overworld'){
        if(light!==undefined&&daylight!==undefined&&daylight!==light)chat.hint(light?'day':'dark',300000);
        daylight=light;
        if(previous&&position.y<12&&!deep)chat.hint('mine',300000);
        deep=position.y<12;
      }
      if(previous&&distance(previous,position)<16)walked+=distance(previous,position);
      previous={...position};
      if(need&&now-started>=30000&&(!lastNeed||lastNeed.item!==need.item||now-lastNeed.at>=240000)){
        if(chat.hint(needTopic(need.item),need,90000))lastNeed={item:need.item,at:now};
      }
      if(walked>140&&chat.hint('travel',{},240000))walked=0;
    }
  };
}
