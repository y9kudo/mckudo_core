import {ProgramBuilder,emptyProgram,tasksToProgram,programSource} from './program-builder.js';
import {Vision3D} from './vision3d.js';
const $=id=>document.getElementById(id),node=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;};
const button=(text,click,cls)=>{const b=node('button',text,cls);b.onclick=click;return b;};
const labels={ready:'In the world',dead:'Dead',disconnected:'Disconnected',connecting:'Connecting',pending:'Pending',running:'Running',completed:'Completed',failed:'Failed',blocked:'Waiting for conditions'};
let state,token='',selected='',mode='blocks',updating=false,settingsDirty=false,viewer,visionLoading=false,visionAbort,inspected,latestVisionAt=0,debugFrames=[];
const catalogs=new Map();let catalogLoading=false;
const drafts=new Map(),agent=()=>state?.agents.find(a=>a.name===selected),draft=()=>drafts.get(selected),message=text=>$('feedback').textContent=text;
const builder=new ProgramBuilder($('taskBlocks'),{onChange:program=>{if(!draft())return;draft().text=JSON.stringify(program,null,2);draft().dirty=true;renderDraftStatus();},onMessage:message});
function renderDraftStatus(){$('draftStatus').textContent=draft()?.dirty?'Unsaved changes':'Applied program';}
function parseProgram(){const value=JSON.parse(draft()?.text||'null');if(Array.isArray(value))return value;if(!value||value.schemaVersion!==1||!Array.isArray(value.nodes))throw new Error('Program requires schemaVersion: 1, a name and nodes: [].');return value;}
function renderEditor(){if(!draft())return;renderDraftStatus();$('taskCode').hidden=mode!=='code';$('programJS').hidden=mode!=='js';$('taskBlocks').hidden=mode!=='blocks';for(const [id,value]of [['blocksMode','blocks'],['codeMode','code'],['jsMode','js']])$(id).classList.toggle('active',mode===value);$('taskCode').value=draft().text;try{const program=parseProgram();if(Array.isArray(program)&&mode!=='code')throw new Error('Task dependency queues use JSON mode; their policies are preserved.');if(mode==='blocks')builder.load(program);if(mode==='js')$('programJS').value=programSource(program);}catch(error){message(error.message);if(mode==='blocks'){mode='code';renderEditor();}}}
function choose(name){eyeRequest?.abort();eyeRequest=null;clearEyes('Waiting for a live frame');selected=name;settingsDirty=false;visionAbort?.abort();viewer?.setActive(false);inspected=null;$('addWaypoint').disabled=true;if(!drafts.has(name)){let document;try{document=tasksToProgram(agent()?.tasks||[]);}catch{document=agent()?.tasks||[];mode='code';}drafts.set(name,{text:JSON.stringify(document,null,2),dirty:false});}render();renderEditor();builder.setCatalog(catalogs.get(name)||[]);void refreshCatalog();void refreshVision();}
async function command(name,command,args){message('Running…');try{const response=await fetch('/api/command',{method:'POST',headers:{'Content-Type':'application/json','X-Overmind-Token':token},body:JSON.stringify({name,command,args})});const result=await response.json();if(!response.ok)throw new Error(result.error||'Command failed.');message('Completed.');await refresh();return true;}catch(error){message(error.message);return false;}}
async function refreshCatalog(){if(catalogLoading||!selected||catalogs.has(selected)||agent()?.state.status!=='ready')return;catalogLoading=true;const name=selected;try{const response=await fetch('/api/catalog?name='+encodeURIComponent(name));if(!response.ok)return;const data=await response.json();if(data.status==='ready'){catalogs.set(name,data.items);if(name===selected)builder.setCatalog(data.items);}}catch{}finally{catalogLoading=false;}}
async function applyProgram(name=selected){try{const program=JSON.parse(drafts.get(name).text);if(await command(name,'tasks',{tasks:Array.isArray(program)?program:[{id:'visual-program',title:program.name,type:'program',program}]})){drafts.get(name).dirty=false;if(name===selected)renderDraftStatus();return true;}}catch(error){message(error.message);}return false;}
function render(){
  if(!state)return;$('version').textContent='Version Arthas / '+state.version;$('online').textContent=state.agents.filter(a=>a.state.status==='ready').length+' / '+state.agents.length;$('agents').replaceChildren();
  for(const a of state.agents){const b=button('',()=>choose(a.name),'agent'+(a.name===selected?' active':''));b.append(node('span',a.name[0],'avatar'),node('b',a.name),node('small',labels[a.state.status]||a.state.status));$('agents').append(b);}
  const a=agent();if(!a)return;const p=a.state.position;$('agentName').textContent=a.name;$('agentState').textContent=(labels[a.state.status]||a.state.status)+' · '+(a.state.dimension||'World not loaded')+(a.recovery?' · recovery: '+a.recovery.phase:'')+(a.error?' · '+a.error:'');$('position').textContent=p?[p.x,p.y,p.z].map(v=>v.toFixed(1)).join(' / '):'—';$('vitals').textContent=(a.state.health??'—')+' / '+(a.state.food??'—');$('samples').textContent=(a.learning?.samples||0)+' transitions';$('recipes').textContent=a.recipes?.source==='server'?`${a.recipes.indexedOutputs} indexed / ${a.recipes.announced} received`:a.recipes?.source==='version-catalog'?'Legacy version catalog':'Waiting for login';
  if(!settingsDirty){$('movementStyle').value=a.settings?.movementStyle||'natural';$('humanizeMode').checked=Boolean(a.settings?.humanizeMode);$('viewDistance').value=a.settings?.viewDistance||24;}
  $('controls').replaceChildren();const cmds=a.state.status==='disconnected'?[['Connect','connect']]:a.state.status==='dead'?[['Respawn','respawn'],['Disconnect','disconnect']]:[['Start program','start'],['Pause','pause'],['Disconnect','disconnect']];
  for(const [title,cmd]of cmds){const b=button(title,async()=>{const name=selected;if(cmd==='start'){try{const document=parseProgram();if(!(Array.isArray(document)?document:document.nodes).length)throw new Error('Add at least one program block before starting.');}catch(error){message(error.message);return;}if(drafts.get(name)?.dirty&&!await applyProgram(name))return;}await command(name,cmd);},cmd==='start'?'primary':'');b.disabled=a.busy&&cmd!=='pause';$('controls').append(b);}
  $('taskProgress').replaceChildren();for(const t of a.taskState||[]){const row=node('div',undefined,'task-state');row.append(node('span',labels[t.status]||t.status,'status '+t.status),node('span',a.tasks.find(item=>item.id===t.id)?.title||t.id));if(t.reason)row.append(node('span',t.reason,'muted'));if(t.failures)row.append(node('span','Failures: '+t.failures,'muted'));const task=a.tasks.find(item=>item.id===t.id);if(task?.dependsOn?.length)row.append(node('span','After: '+task.dependsOn.join(', '),'muted'));if(t.status==='failed'||t.uncertain)row.append(button('Retry task',()=>command(selected,'taskRetry',{id:t.id})));$('taskProgress').append(row);}
  builder.updateStates(a.taskState?.find(t=>t.program)?.program);
  $('schematicState').textContent=a.schematic?`${a.schematic.format} · ${a.schematic.blockCount} blocks${a.schematic.origin?' · origin '+Object.values(a.schematic.origin).join(', '):''}`:'No schematic loaded.';
  const project=state.construction?.find(p=>p.id==='schematic-'+a.name);if(project)$('schematicState').textContent+=` · team: ${project.confirmed} / ${project.total} observed · ${project.leases.length} workers placing`;
  $('buildTogether').disabled=a.busy||!a.schematic;
  $('inventory').replaceChildren();const items=[...Object.entries(a.state.equipment||{}).filter(([,i])=>i).map(([slot,i])=>({...i,equipped:slot})),...a.inventory];$('slotCount').textContent=a.inventory.length+' occupied inventory slots';for(const item of items){const cell=node('div',undefined,'slot');cell.append(node('strong',item.name.replaceAll('_',' ')),node('small',item.equipped?'Equipped · '+item.equipped:'Slot '+item.slot),node('b',String(item.count)));$('inventory').append(cell);}if(!items.length)$('inventory').append(node('p','Inventory is empty.','empty'));
  $('perceptionState').textContent=JSON.stringify({construction:state.construction,perception:a.perception,combat:a.combat,plannedWithdrawal:state.storageAllocation?.plans.find(p=>p.agent===a.name)||null,cooperation:state.cooperation?{worldId:state.cooperation.worldId,active:state.cooperation.active,conflicts:state.cooperation.conflicts,leases:state.cooperation.leases.filter(l=>l.agent===a.name),waiting:state.cooperation.waiting.filter(w=>w.agent===a.name)}:null},null,2);
  const decision=a.brain?.cognitive;$('decisionPhase').textContent=decision?decision.phase+' · '+decision.records+' learned contexts · '+(a.brain.reason||''):'The cognitive decision service is not active.';
  $('decisionChoices').replaceChildren();for(const row of decision?.ranking?.slice(0,8)||[]){const element=node('div',undefined,'event');element.append(node('b',String(row.priority)),node('b',row.id),node('span',row.blocked||'Estimated cost '+Number(row.estimatedCost).toFixed(2)+' · learned '+Number(row.learnedCost).toFixed(2)));$('decisionChoices').append(element);}
  $('decisionJournal').replaceChildren();for(const event of [...(decision?.journal||[])].slice(-12).reverse()){const element=node('div',undefined,'event');element.append(node('time',new Date(event.at).toLocaleTimeString()),node('b',event.phase),node('span',event.reason||[event.id,event.outcome].filter(Boolean).join(' · ')));$('decisionJournal').append(element);}
  const c=a.cognition,l=a.learning;$('cognitionStats').textContent=c?`Experience ${c.samples} · updates ${c.updates} · loss ${Number(c.loss).toFixed(4)}`:'No planning samples yet.';$('learningStats').textContent=l?`Movement samples ${l.samples} · updates ${l.updates} · remembered failures ${l.rememberedFailures}`:'No movement samples yet.';
  $('craftPlan').replaceChildren();for(const step of a.survival?.plan||[]){const row=node('div',undefined,'event');row.append(node('b','Need '+step.missing),node('span',step.item.replace('minecraft:','')),node('span',step.recipeId||'Find an observed source'));$('craftPlan').append(row);}if(!a.survival?.plan?.length)$('craftPlan').append(node('p','Resource dependencies appear when a resource goal runs.','muted'));
  for(const [id,journal]of [['cognitionJournal',c?.journal],['learningJournal',l?.journal]]){$(id).replaceChildren();for(const event of [...(journal||[])].slice(-10).reverse()){const row=node('div',undefined,'event');row.append(node('time',new Date(event.at).toLocaleTimeString()),node('b',(event.skill||'Movement')+' · '+event.outcome),node('span',event.detail||event.reason||event.item||''));$(id).append(row);}}
  const recipient=$('recipient'),old=recipient.value,names=state.agents.filter(item=>item.name!==selected).map(item=>item.name);if([...recipient.options].map(o=>o.value).join()!==names.join()){recipient.replaceChildren(...names.map(name=>{const option=node('option',name);option.value=name;return option;}));if(names.includes(old))recipient.value=old;}
  $('log').replaceChildren();for(const event of state.log.filter(item=>item.name===selected).slice(-30).reverse()){const row=node('div',undefined,'event');row.append(node('time',new Date(event.at).toLocaleTimeString()),node('b',event.event),node('span',event.detail));$('log').append(row);}
}
async function refresh(){if(updating)return;updating=true;try{const response=await fetch('/api/state');if(!response.ok)throw new Error('Dashboard unavailable.');state=await response.json();token=state.token;if(!selected&&state.agents.length)choose((state.agents.find(a=>a.state.status==='ready')||state.agents[0]).name);else render();void refreshCatalog();$('lamp').className='online';$('connection').textContent='Connected to dashboard';}catch(error){$('lamp').className='';$('connection').textContent='Dashboard disconnected';}finally{updating=false;}}
function textureStatus(textures){$('textureStatus').textContent=textures?.textures?`${textures.label} · ${textures.textures} textures · ${textures.models} models · local only`:'No textures loaded. Select your Minecraft client JAR or resource pack ZIP.';}
let eyeRequest=null;
let eyeView=null,eyePoint=null;
function inspectEye(){
  if(!eyeView)return;
  const {width,height,focus,range}=eyeView.summary;
  let sample=focus,distance=focus.distance;
  if(eyePoint){
    const [x,y]=eyePoint,offset=4*(y*width+x),raw=eyeView.raw;
    const read=i=>raw.charCodeAt(i)+256*raw.charCodeAt(i+1);
    sample=eyeView.legend[read(offset)];
    distance=read(offset+2)/100;
  }
  $('eyePoint').textContent=eyePoint?'Pixel '+eyePoint.join(' × '):'Crosshair';
  $('eyeFocus').textContent=sample.kind==='unknown'?'Unloaded terrain':sample.kind==='range'?'Clear to '+range+' m':
    sample.name.replaceAll('_',' ')+' · '+distance.toFixed(2)+' m';
}
for(const id of ['eyeColor','eyeDepth']){
  const canvas=$(id),clamp=(n,max)=>Math.max(0,Math.min(max-1,Math.floor(n)));
  const pick=e=>{
    if(!eyeView)return;
    const r=canvas.getBoundingClientRect();
    eyePoint=[clamp((e.clientX-r.left)*canvas.width/r.width,canvas.width),
      clamp((e.clientY-r.top)*canvas.height/r.height,canvas.height)];
    inspectEye();
  };
  canvas.onpointermove=canvas.onpointerdown=pick;
  canvas.onblur=canvas.onpointerleave=()=>{eyePoint=null;inspectEye();};
  canvas.onkeydown=e=>{
    if(!eyeView||!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Escape'].includes(e.key))return;
    e.preventDefault();
    const [x,y]=eyePoint??[Math.floor(canvas.width/2),Math.floor(canvas.height/2)];
    eyePoint=e.key==='Escape'?null:[clamp(x+Number(e.key==='ArrowRight')-Number(e.key==='ArrowLeft'),canvas.width),
      clamp(y+Number(e.key==='ArrowDown')-Number(e.key==='ArrowUp'),canvas.height)];
    inspectEye();
  };
}
function drawEyes(id,bytes,channels){
  const canvas=$(id),ctx=canvas.getContext('2d'),rgba=ctx.createImageData(canvas.width,canvas.height);
  const raw=atob(bytes);
  for(let p=0;p<canvas.width*canvas.height;p++){
    for(let k=0;k<3;k++)rgba.data[p*4+k]=raw.charCodeAt(p*channels+(channels===1?0:k));
    rgba.data[p*4+3]=255;
  }
  ctx.putImageData(rgba,0,0);
}
function clearEyes(message){
  eyePoint=null;eyeView=null;
  $('eyePoint').textContent='Crosshair';
  for(const id of ['eyeColor','eyeDepth'])$(id).getContext('2d').clearRect(0,0,$(id).width,$(id).height);
  $('eyeFocus').textContent=message;
  $('eyeTargets').textContent='';
  $('eyeGaps').textContent='';
}
async function refreshEyes(name){
  if(eyeRequest)return;
  const controller=new AbortController();
  eyeRequest=controller;
  try{
    const result=await fetch('/api/eyes?'+new URLSearchParams({name}),{signal:controller.signal});
    const frame=await result.json();
    if(name!==selected||$('tab-vision').hidden)return;
    if(!result.ok||frame.status!=='ready'){clearEyes('Waiting for a live frame');return;}
    drawEyes('eyeColor',frame.color,3);
    drawEyes('eyeDepth',frame.depth,1);
    eyeView={summary:frame.summary,legend:frame.map.legend,raw:atob(frame.map.samples)};
    inspectEye();
    const {entities,hazards,unknownFraction,fov}=frame.summary;
    const label=s=>s.name.replaceAll('_',' ')+' · '+s.distance.toFixed(1)+' m';
    $('eyeTargets').textContent=[...hazards,...entities].slice(0,4).map(label).join(' / ')||'No targets or hazards in view';
    $('eyeGaps').textContent=fov+'° view · '+Math.round(100*unknownFraction)+'% unknown';
  }catch{if(name===selected&&!controller.signal.aborted)clearEyes('Camera unavailable');}
  finally{if(eyeRequest===controller)eyeRequest=null;}
}
async function refreshVision(){
  if(document.hidden||visionLoading||!selected||$('tab-vision').hidden)return;visionLoading=true;const name=selected,controller=new AbortController();visionAbort=controller;
  void refreshEyes(name);
  try{const params=new URLSearchParams({name,radius:$('visionRadius').value,down:$('visionDown').value,up:$('visionUp').value}),response=await fetch('/api/vision3d?'+params,{signal:controller.signal});const snapshot=await response.json();if(!response.ok)throw new Error(snapshot.error||'Could not read vision.');if(name!==selected||$('tab-vision').hidden)return;
    textureStatus(snapshot.textures);if(snapshot.status!=='ready'){$('visionEmpty').hidden=false;$('visionEmpty').textContent='Connect this agent to receive its world.';viewer?.setActive(false);return;}
    if(!viewer)viewer=new Vision3D($('vision3D'),{onMode:mode=>$('cameraMode').value=mode,onInspect:block=>{inspected=block;$('visionDetail').textContent=block.name+' · '+Object.values(block.position).join(' / ');$('blockProperties').textContent=Object.entries(block.properties||{}).map(([key,value])=>key+'='+value).join(' · ')||'No state properties';$('addWaypoint').disabled=false;},onStatus:stats=>$('visionStats').textContent=`${stats.blocks.toLocaleString()} blocks · ${stats.entities} entities · ${stats.waypoints} route steps${stats.steering?' · '+stats.steering:''}${stats.truncated?' · volume capped':''}`});
    viewer.mode=$('cameraMode').value;viewer.showRoute=$('showRoute').checked;viewer.showEntities=$('showEntities').checked;viewer.showGaze=$('showGaze').checked;viewer.update(snapshot);viewer.setActive(true);$('visionEmpty').hidden=true;latestVisionAt=Date.now();$('visionInfo').textContent=`${snapshot.dimension.replace('minecraft:','')} · ${snapshot.loadedChunks} loaded chunks${snapshot.consistent?'':' · updating terrain'}`;
  }catch(error){if(error.name!=='AbortError'){$('visionInfo').textContent=error.message;if(!viewer){$('visionEmpty').hidden=false;$('visionEmpty').textContent='3D preview unavailable: '+error.message;}}}finally{visionLoading=false;}
}
for(const tab of document.querySelectorAll('[data-tab]'))tab.onclick=()=>{for(const b of document.querySelectorAll('[data-tab]')){b.classList.toggle('active',b===tab);$('tab-'+b.dataset.tab).hidden=b!==tab;}viewer?.setActive(tab.dataset.tab==='vision');if(tab.dataset.tab==='vision')void refreshVision();};
for(const [id,next]of [['blocksMode','blocks'],['codeMode','code'],['jsMode','js']])$(id).onclick=()=>{try{parseProgram();mode=next;renderEditor();}catch(error){message('Fix the JSON first: '+error.message);}};
$('taskCode').oninput=()=>{if(draft()){draft().text=$('taskCode').value;draft().dirty=true;renderDraftStatus();}};
$('saveTasks').onclick=()=>applyProgram();
$('loadPreset').onclick=()=>{const preset=$('programPreset').value,program=emptyProgram();if(preset==='tools'){program.name='First tools and furnace';program.nodes=[{id:'tools',type:'resources',title:'Reach the stone age',targets:{'minecraft:stone_pickaxe':1,'minecraft:furnace':1}}];}if(preset==='diamond'){program.name='Diamond equipment';program.nodes=[{id:'diamond-kit',type:'resources',title:'Craft diamond equipment',targets:Object.fromEntries(['helmet','chestplate','leggings','boots','pickaxe','sword'].map(item=>['minecraft:diamond_'+item,1]))}];}if(preset==='conditions'){program.name='Observe, decide, repeat';program.nodes=[{id:'wood-check',type:'if',title:'Check wood supply',condition:{fact:'/inventory/minecraft:oak_log',lt:4},then:[{id:'wood',type:'resources',title:'Gather available wood',targets:{'#logs':4}}],else:[]},{id:'stone-loop',type:'until',title:'Collect four cobblestone',condition:{fact:'/inventory/minecraft:cobblestone',gte:4},maxIterations:4,children:[{id:'stone',type:'resources',title:'Reach cobblestone',targets:{'minecraft:cobblestone':4}}]},{id:'tools',type:'parallel',title:'Two resource goals',children:[{id:'pickaxe',type:'resources',targets:{'minecraft:stone_pickaxe':1}},{id:'furnace',type:'resources',targets:{'minecraft:furnace':1}}]}];}if(!draft())return;draft().text=JSON.stringify(program,null,2);draft().dirty=true;renderEditor();};
function download(filename,text,type){const url=URL.createObjectURL(new Blob([text],{type})),link=document.createElement('a');link.href=url;link.download=filename;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
$('exportProgram').onclick=()=>{try{download('agent-program.json',JSON.stringify(parseProgram(),null,2)+'\n','application/json');}catch(error){message(error.message);}};$('exportJS').onclick=()=>{try{download('agent.js',programSource(parseProgram()),'text/javascript');}catch(error){message(error.message);}};
$('importProgram').onchange=async()=>{try{const file=$('importProgram').files[0];if(!file)return;if(file.size>60000)throw new Error('Program JSON exceeds 60 KB.');const program=JSON.parse(await file.text());if(Array.isArray(program))mode='code';else builder.load(program);draft().text=JSON.stringify(program,null,2);draft().dirty=true;renderEditor();message('Program imported. Apply it when ready.');}catch(error){message(error.message);}finally{$('importProgram').value='';}};
$('connectAll').onclick=async()=>{for(const a of state?.agents||[])await command(a.name,'connect');};
$('movementStyle').onchange=$('humanizeMode').onchange=()=>settingsDirty=true;$('viewDistance').oninput=()=>settingsDirty=true;
$('saveSettings').onclick=async()=>{if(await command(selected,'settings',{movementStyle:$('movementStyle').value,humanizeMode:$('humanizeMode').checked,viewDistance:Number($('viewDistance').value)}))settingsDirty=false;};
$('setGoal').onclick=async()=>{const name=selected;if(await command(name,'goal',{target:$('goal').value})){drafts.delete(name);choose(name);}};
$('give').onclick=()=>command(selected,'give',{to:$('recipient').value,item:$('giftItem').value.trim(),count:1});$('sendAction').onclick=()=>{try{void command(selected,'action',JSON.parse($('action').value));}catch(error){message(error.message);}};
async function upload(path,file,name){if(!file)throw new Error('Select a file first.');const response=await fetch(path,{method:'POST',headers:{'X-Overmind-Token':token,'X-Overmind-Name':name||selected,'X-Overmind-Filename':encodeURIComponent(file.name)},body:file});const data=await response.json();if(!response.ok)throw new Error(data.error);return data.result;}
$('uploadSchematic').onclick=async()=>{try{const result=await upload('/api/schematic',$('schematicFile').files[0]);message(`Loaded ${result.blockCount} schematic blocks.`);await refresh();}catch(error){message(error.message);}};$('buildSchematic').onclick=()=>command(selected,'buildSchematic',{maxActions:16});$('buildTogether').onclick=()=>command(selected,'buildTogether',{maxActions:16});
$('uploadTextures').onclick=async()=>{try{message('Reading local texture archive…');textureStatus(await upload('/api/textures',$('textureFile').files[0]));message('Minecraft textures loaded locally.');void refreshVision();}catch(error){message(error.message);}};
for(const id of ['visionRadius','visionDown','visionUp'])$(id).oninput=()=>{$('visionRadiusValue').textContent=$('visionRadius').value;void refreshVision();};
$('cameraMode').onchange=()=>{if(viewer)viewer.mode=$('cameraMode').value;};$('resetCamera').onclick=()=>{viewer?.reset();$('cameraMode').value='orbit';};
for(const [id,key]of [['showRoute','showRoute'],['showEntities','showEntities'],['showGaze','showGaze']])$(id).onchange=()=>{if(viewer)viewer[key]=$(id).checked;};
$('addWaypoint').onclick=()=>{if(!inspected||!draft())return;try{const program=parseProgram();program.nodes.push({id:'waypoint-'+crypto.randomUUID().slice(0,8),title:'Waypoint above '+inspected.name.replace('minecraft:',''),type:'navigate',position:{...inspected.position,y:inspected.position.y+1},range:1,bridge:true,excavate:false});draft().text=JSON.stringify(program,null,2);draft().dirty=true;renderEditor();message('Waypoint added to the program. Review and apply it.');}catch(error){message(error.message);}};
$('refreshDiagnostics').onclick=async()=>{try{const response=await fetch('/api/diagnostics'),data=await response.json();if(!response.ok)throw new Error(data.error);const lines=[];for(const a of data.agents)for(const [phase,t]of Object.entries(a.performance))lines.push(`${a.name} · ${phase} · last ${t.lastMs.toFixed(2)} ms · mean ${(t.totalMs/t.calls).toFixed(2)} ms · max ${t.maxMs.toFixed(2)} ms`);$('phaseMetrics').textContent=lines.join('\n')||'No measurements yet.';debugFrames=data.replay.filter(frame=>frame.name===selected);$('replayFrame').max=String(Math.max(0,debugFrames.length-1));$('replayFrame').value=$('replayFrame').max;$('replayFrame').dispatchEvent(new Event('input'));}catch(error){message(error.message);}};
$('replayFrame').oninput=()=>{$('replayDetail').textContent=debugFrames[Number($('replayFrame').value)]?JSON.stringify(debugFrames[Number($('replayFrame').value)],null,2):'History is empty.';};
void refresh();void fetch('/api/textures').then(response=>response.json()).then(textureStatus).catch(()=>{});setInterval(refresh,1000);setInterval(()=>{void refreshVision();if(latestVisionAt)$('visionFreshness').textContent='Snapshot '+((Date.now()-latestVisionAt)/1000).toFixed(1)+' s ago';},500);
document.addEventListener('visibilitychange',()=>{viewer?.setActive(!document.hidden&&!$('tab-vision').hidden);if(!document.hidden)void refreshVision();});
window.addEventListener('pagehide',()=>{visionAbort?.abort();viewer?.dispose();});
