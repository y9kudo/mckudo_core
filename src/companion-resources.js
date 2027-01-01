import { plainStack } from '../packages/omconnect/src/handoff.js';

// Only ordinary supplies can be requested. Never interpret a player-supplied item ID as a command.
const foods = ['bread','cooked_beef','cooked_porkchop','cooked_mutton','cooked_chicken','cooked_rabbit',
  'cooked_cod','cooked_salmon','baked_potato','carrot','apple','melon_slice','pumpkin_pie'];
const woods = ['oak','dark_oak','spruce','birch','jungle','acacia','mangrove','cherry','pale_oak'];
const logs = woods.map(name=>name+'_log');
const planks = woods.map(name=>name+'_planks');
const families = new Map(Object.entries({food:foods,logs,planks,fuel:['coal','charcoal'],
  blocks:['cobblestone','cobbled_deepslate','dirt','netherrack']}));
const staples = ['cobblestone','cobbled_deepslate','dirt','netherrack','sand','gravel','flint','stick','torch',
  'arrow','string','feather','bone','leather','coal','charcoal','raw_iron','raw_copper','raw_gold','iron_ingot',
  'copper_ingot','gold_ingot','redstone','lapis_lazuli','wheat','sugar_cane','bamboo','wool','white_wool','clay_ball',
  'snowball','obsidian','crafting_table','furnace','glass','ladder','boat','cactus','oak_sapling','wheat_seeds'];
const allowed = new Set([...foods,...logs,...planks,...staples]);
// The partner may donate equipment. Never offer gear, gems or progression items back.
const donations = new Set(['diamond','emerald','ender_pearl','ender_eye','blaze_rod','blaze_powder','shield','bow',
  'crossbow','golden_apple','bucket','water_bucket','flint_and_steel','bed','white_bed',
  ...['leather','iron','diamond','golden','netherite','chainmail'].flatMap(m=>['helmet','chestplate','boots','leggings'].map(t=>m+'_'+t)),
  ...['wooden','stone','iron','diamond','golden','netherite'].flatMap(m=>['axe','pickaxe','shovel','sword','hoe'].map(t=>m+'_'+t))]);
const aliases = new Map(Object.entries({
  wood:'logs',log:'logs',timber:'logs','wood logs':'logs',lumber:'logs',plank:'planks',boards:'planks',
  'wooden planks':'planks',meal:'food',meals:'food','something to eat':'food',steak:'cooked_beef',
  beef:'cooked_beef',pork:'cooked_porkchop',porkchop:'cooked_porkchop',chicken:'cooked_chicken',
  mutton:'cooked_mutton',cobble:'cobblestone',stone:'cobblestone',rock:'cobblestone',iron:'iron_ingot',
  'iron ore':'raw_iron','copper ore':'raw_copper','gold ore':'raw_gold','coal ore':'coal',gold:'gold_ingot',
  copper:'copper_ingot',torches:'torch',lapis:'lapis_lazuli','building blocks':'blocks',block:'blocks',
  'redstone dust':'redstone',wool:'white_wool',table:'crafting_table','baked potatoes':'baked_potato'
}));
for(const word of [...allowed,...donations,...families.keys()]){
  const text=word.replaceAll('_',' ');
  if(!aliases.has(text))aliases.set(text,word);
  if(!text.endsWith('s'))aliases.set(text+'s',word);
}
for(const wood of woods)aliases.set(wood.replaceAll('_',' ')+' wood',wood+'_log');

const commands = {
  follow:/^(?:follow(?: me)?|come (?:here|with me)|join me|let's go|team up|co-?op|resume|keep up|on me|come back)$/,
  stay:/^(?:stay|hold|wait|stop|hold position|guard)(?: here| there| for me| still)?$/,
  solo:/^(?:solo|go solo|return to solo|end co-?op|stop following(?: me)?|continue (?:the )?campaign)$/,
  need:/^(?:what (?:do you|d'you) need(?: from me)?|need anything|what are you missing|how can i help|needs?)$/,
  stock:/^(?:inventory|supplies|what (?:have you got|do you have|can you spare|are you carrying)|show (?:me )?your inventory)$/,
  status:/^(?:status|how are you(?: doing)?|are you (?:ok|okay|hurt)|what are you doing|health|report)$/,
  location:/^(?:where are you(?: now)?|coords|coordinates|location|position)$/,
  distance:/^(?:how far (?:away )?are you(?: from me)?|how far apart are we|distance|are you close)$/,
  time:/^(?:time|what time is it(?: now)?|is it (?:day|night)(?:time)?(?: yet)?|what's the time)$/,
  cancel:/^(?:cancel(?: that| request)?|forget it|never ?mind|stop gathering|drop it)$/,
  thanks:/^(?:thank you|thanks|cheers|good job|nice work|well done|good bot|great job)$/,
  talk:/^(?:talk(?: again)?|speak(?: up)?|chat on|unmute)$/,
  quiet:/^(?:quiet|be quiet|silence|mute|chat off|shh+)$/,
  help:/^(?:help|commands|what can you do|how does this work)$/,
  hello:/^(?:hello|hi|hey|good (?:morning|evening)|howdy|yo)$/,
  joke:/^(?:joke|tell me (?:a joke|something funny)|make me laugh|another joke)$/,
  advice:/^(?:advice|tip|any (?:advice|tips|ideas)|what should we do(?: next)?|what's next)$/,
  hungry:/^(?:i'm hungry|i am hungry|feed me|i'm starving)$/,
  danger:/^(?:watch out|danger|look out|help me|cover me)$/,
  gift:/^(?:take (?:it|this|these)|here you go|for you|i have supplies|pick (?:it|this) up)$/
};
const gatherable = new Set(['logs',...logs,'cobblestone','cobbled_deepslate','raw_iron','raw_copper','raw_gold','coal','fuel','dirt','blocks']);
const numberWords=new Map(Object.entries({a:1,an:1,some:1,one:1,two:2,three:3,four:4,five:5,six:6,eight:8,ten:10,twelve:12,sixteen:16,'a stack of':64}));

export function parseCompanionMessage(text, username='Arthas'){
  if(typeof text!=='string'||text.length>220||/[\x00-\x1f\x7f§/]/.test(text))return null;
  const line=text.trim().toLowerCase().replaceAll('’',"'").replace(/ +/g,' ').replace(/[.!?]+$/,'');
  const names=[username.toLowerCase(),'arthas'];
  const prefix=/^(?:hey,? )?@?([a-z0-9_]{1,16})(?:[,!:] *| +)(.+)$/.exec(line);
  const suffix=/^(.+), *@?([a-z0-9_]{1,16})$/.exec(line);
  const addressed=prefix&&names.includes(prefix[1])?prefix[2]:suffix&&names.includes(suffix[2])?suffix[1]:null;
  if(!addressed)return null;
  const body=addressed.replace(/[.!?]+$/,'').replace(/^(?:please |(?:can|could|would) you (?:please )?)/,'').replace(/,? please$/,'');
  const quantity=/^how (?:much|many) ([a-z_ ]+) (?:do you have|are you carrying|have you got)$/.exec(body)??
    /^(?:do you have|have you got) (?:any |an? )?([a-z_ ]+)$/.exec(body);
  if(quantity){
    const item=aliases.get(quantity[1].replaceAll('_',' '));
    return item?{kind:'count',item}:{kind:'unknown'};
  }
  for(const [kind,pattern] of Object.entries(commands))if(pattern.test(body)){
    return kind==='hungry'?{kind:'give',item:'food',count:2}:{kind};
  }
  const meet=/^(?:meet me at|come to|i'm at|i am at) (-?\d{1,8})[, ]+(-?\d{1,4})[, ]+(-?\d{1,8})$/.exec(body);
  if(meet){
    const [x,y,z]=meet.slice(1).map(Number);
    if(Math.max(Math.abs(x),Math.abs(z))<30000000&&y>=-64&&y<=319)return {kind:'meet',position:{x,y,z}};
  }
  const request=/^(give me|share|spare|bring me|pass me|i need|can i (?:have|get)|i'd like|drop|give|gather|collect|mine|get me|find me|chop|i have|i've got|i dropped|take|i can give you|do you need|i brought you|here is|here are) (?:(a stack of|a|an|some|one|two|three|four|five|six|eight|ten|twelve|sixteen|\d{1,2}) )?([a-z_ ]+)$/.exec(body);
  if(request){
    const [,verb,amount='1',words]=request;
    const count=numberWords.get(amount)??Number(amount);
    const item=aliases.get(words.replaceAll('_',' '));
    const kind=/^(?:i have|i've got|i dropped|take|i can give you|do you need|i brought you|here is|here are)$/.test(verb)?'gift':
      /^(?:gather|collect|mine|get me|find me|chop)$/.test(verb)?'gather':'give';
    if(item&&count>=1&&count<=64&&(kind!=='gather'||gatherable.has(item))&&
       (kind==='gift'||!donations.has(item)))return {kind,item,count};
  }
  return {kind:'unknown'};
}

export const shortId = name=>name.replace(/^minecraft:/,'');
export const matchesSupply = (item,group)=>group===item||families.get(group)?.includes(item)===true;
export const isSupply = item=>allowed.has(item);
export const acceptsGift = item=>allowed.has(item)||donations.has(item);
const costs={helmet:5,chestplate:8,leggings:7,boots:4,pickaxe:3,sword:2,axe:3,shovel:1,hoe:2};
const parts={iron:'iron_ingot',golden:'gold_ingot',stone:'cobblestone'};
const recipes={
  bow:{string:3,stick:3},shield:{iron_ingot:1,'#planks':6},bucket:{iron_ingot:3},
  flint_and_steel:{iron_ingot:1,flint:1},crafting_table:{'#planks':4},furnace:{cobblestone:8}
};
/** Only request ingredients for unfinished equipment. Worn pieces count as owned. */
export function supplyTargets(client,targets={}){
  const result={...targets};
  for(const [id,n] of Object.entries(targets)){
    const name=shortId(id);
    const tool=/^(iron|golden|stone)_(helmet|chestplate|leggings|boots|pickaxe|sword|axe|shovel|hoe)$/.exec(name);
    const ingredients=tool?{[parts[tool[1]]]:costs[tool[2]]}:recipes[name];
    if(!ingredients)continue;
    const missing=Math.max(0,n-(client.inventory.ownedCount?.(name)??client.inventory.count(name)));
    if(!missing)continue;
    for(const [part,cost] of Object.entries(ingredients)){
      const key=part.startsWith('#')?part:'minecraft:'+part;
      result[key]=(result[key]??0)+cost*missing;
    }
  }
  return result;
}
const units=(inv,item)=>inv['minecraft:'+item]??inv[item]??0;
const sum=(inv,group)=>families.get(group).reduce((n,item)=>n+units(inv,item),0);
export const quantityFor=(inv,item)=>families.has(item)?sum(inv,item):units(inv,item);
export function needTopic(item){
  if(matchesSupply(item,'food')||item==='food')return 'needFood';
  if(matchesSupply(item,'fuel')||item==='fuel')return 'needFuel';
  if(['planks','logs','stick'].includes(item)||matchesSupply(item,'logs')||matchesSupply(item,'planks'))return 'needWood';
  if(['arrow','feather','flint','string'].includes(item))return 'needRange';
  if(item?.endsWith('_ingot'))return 'needMetal';
  if(item==='blocks'||matchesSupply(item,'blocks'))return 'needBlocks';
  return 'need';
}
const keep = {stick:4,torch:4,arrow:8,iron_ingot:3,crafting_table:1,furnace:1,obsidian:10};
const pool = {food:8,logs:4,planks:8,fuel:4};

function reserve(inv,item,targets){
  let minimum=Math.max(keep[item]||0,units(targets,item));
  if(['cobblestone','cobbled_deepslate'].includes(item))minimum=Math.max(minimum,16);
  for(const [group,n] of Object.entries(pool)){
    if(!matchesSupply(item,group))continue;
    const required=Math.max(n,targets['#'+group]||0);
    minimum=Math.max(minimum,required-sum(inv,group)+units(inv,item));
  }
  return minimum;
}

/** Choose one material per handoff, reserving food and wood across equivalent stacks. */
export function offerFor(inv,group,count,targets={},stacks){
  const candidates=families.get(group)??[group];
  return candidates.filter(isSupply).map(item=>{
    const available=units(inv,item);
    const ordinary=stacks?stacks.filter(s=>s.name===item&&plainStack(s)).reduce((n,s)=>n+s.count,0):available;
    const keep=Math.max(reserve(inv,item,targets),available-ordinary);
    return {item,count:Math.min(count,available-keep),keep};
  }).filter(s=>s.count>0).sort((a,b)=>b.count-a.count)[0]??null;
}

export function needFor(inv,targets={}){
  const meals=sum(inv,'food');
  if(meals<4)return {item:'food',count:4-meals};
  for(const [id,n] of Object.entries(targets)){
    const item=shortId(id).replace(/^#/,'');
    const have=quantityFor(inv,item);
    if(have<n&&(families.has(item)||allowed.has(item)))return {item,count:Math.min(16,n-have)};
  }
  if(sum(inv,'logs')+sum(inv,'planks')<2)return {item:'logs',count:2};
  if(sum(inv,'fuel')<2)return {item:'fuel',count:2};
  if(sum(inv,'blocks')<8)return {item:'blocks',count:8-sum(inv,'blocks')};
  return null;
}

export function supplies(inv,targets,stacks){
  return [...new Set(Object.keys(inv).map(shortId))].map(item=>offerFor(inv,item,64,targets,stacks))
    .filter(Boolean).sort((a,b)=>b.count-a.count).slice(0,3);
}
const labels={cooked_beef:'steak',food:'food',logs:'logs',fuel:'coal or charcoal',blocks:'building blocks',planks:'planks'};
const uncountable=/^(?:bread|food|coal|charcoal|dirt|gravel|sand|cobblestone|cobbled_deepslate|cooked_.*|netherrack|raw_.*|redstone|wheat|glass|obsidian|flint|leather|wool|white_wool|bamboo|string|lapis_lazuli|sugar_cane|fuel|.*_planks|wheat_seeds|logs|blocks|planks)$/;
export const label=item=>labels[item]||item.replaceAll('_',' ');
export function amount({item,count}){
  if(item==='food')return count===1?'one meal':count+' meals';
  if(count===1&&['logs','blocks','planks'].includes(item))return '1 '+label(item).slice(0,-1);
  const plural=count>1&&!uncountable.test(item)?(item==='torch'?'es':item==='baked_potato'?'es':'s'):'';
  return count+' '+label(item)+plural;
}
