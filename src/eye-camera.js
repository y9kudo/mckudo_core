import {crc32, deflateSync} from 'node:zlib';
import {selectPerceivedEntities,hostileEntity} from './entity-perception.js';

const air = new Set(['air','cave_air','void_air']);
const hazards = /^(?:lava|fire|soul_fire|magma_block|powder_snow|cactus|wither_rose|sweet_berry_bush)$/;
const full = [[0,0,0,1,1,1]];
const finite = p => p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z);
const clamp = (n,lo,hi) => Math.max(lo,Math.min(n,hi));
const round = n => Math.round(n*100)/100;
const toRad = Math.PI/180;
const colors = [
  [/lava|fire|magma/,0xfa601d],[/water|ice/,0x337dd4],[/grass|moss|leaves|cactus/,0x6a9847],
  [/dirt|farmland|mud/,0x8a6246],[/log|stem|wood|barrel/,0x85633e],[/sand|end_stone/,0xe1ce9a],
  [/planks|table|chest/,0xc09658],[/snow|quartz|birch/,0xe4e7e8],[/portal|amethyst/,0x9656c9],
  [/obsidian|coal/,0x312d41],[/gold|torch/,0xf0c04b],[/iron_ore|raw_iron/,0xcc9982],
  [/diamond|prismarine/,0x46d9c7],[/emerald/,0x20c574],[/copper/,0xca734f],[/lapis/,0x375bd5],
  [/redstone|nether|crimson/,0x923a38],[/deepslate|blackstone/,0x434352],[/stone|andesite|gravel/,0x88878a]
];
const tint = name => colors.find(([pattern])=>pattern.test(name))?.[1] ?? 0x9c8a82;
const rgb = (n,amount) => [n>>16,(n>>8)&255,n&255].map(v=>clamp(Math.round(v*amount),0,255));
function sizes(width,height,range,fov) {
  if(!Number.isInteger(width)||width<5||width>192||!Number.isInteger(height)||height<3||height>108||
      !Number.isFinite(range)||range<2||range>48||!Number.isFinite(fov)||fov<35||fov>125) {
    throw new RangeError('Eye camera requires width 5–192, height 3–108, range 2–48 and horizontal FOV 35–125 degrees.');
  }
}

// Intersect a half-open box. A negative entry is legal when the eye is inside a fluid.
function hitBox(x,y,z,dx,dy,dz,box,limit) {
  let lo=0,hi=limit,axis=1;
  for(let a=0;a<3;a++){
    const o=a===0?x:a===1?y:z, d=a===0?dx:a===1?dy:dz, min=box[a], max=box[a+3];
    if(Math.abs(d)<1e-10){if(o<min||o>=max)return null;continue;}
    const t1=(min-o)/d, t2=(max-o)/d;
    if(Math.min(t1,t2)>lo){lo=Math.min(t1,t2);axis=a;}
    hi=Math.min(hi,Math.max(t1,t2));
    if(lo>=hi)return null;
  }
  return {depth:lo,axis};
}

function terrainRay(origin,dx,dy,dz,read,range) {
  let x=Math.floor(origin.x),y=Math.floor(origin.y),z=Math.floor(origin.z);
  const sx=Math.sign(dx),sy=Math.sign(dy),sz=Math.sign(dz);
  const ax=dx?Math.abs(1/dx):Infinity,ay=dy?Math.abs(1/dy):Infinity,az=dz?Math.abs(1/dz):Infinity;
  let tx=dx?(x+(sx>0?1:0)-origin.x)/dx:Infinity;
  let ty=dy?(y+(sy>0?1:0)-origin.y)/dy:Infinity;
  let tz=dz?(z+(sz>0?1:0)-origin.z)/dz:Infinity;
  let entry=0,face=1;
  while(entry<range){
    const tile=read(x,y,z);
    if(tile===undefined)return {label:0,depth:entry,shade:1};
    if(tile){
      let hit=null;
      if(tile.boxes===full)hit={depth:entry,axis:face};
      else for(const shape of tile.boxes){
        const h=hitBox(origin.x-x,origin.y-y,origin.z-z,dx,dy,dz,shape,hit?.depth??range);
        if(h)hit=h;
      }
      if(hit){
        const shade=hit.axis===0?.77:hit.axis===2?.88:dy>0?.66:1;
        return {label:tile.label,depth:hit.depth,shade,position:{x,y,z}};
      }
    }
    entry=Math.min(tx,ty,tz);
    if(tx===entry){x+=sx;tx+=ax;face=0;}
    if(ty===entry){y+=sy;ty+=ay;face=1;}
    if(tz===entry){z+=sz;tz+=az;face=2;}
  }
  return {label:1,depth:range,shade:1};
}

function projectEntities(client,origin,basis,width,height,scale,range,palette) {
  const world=client.state.dimension;
  const entries=selectPerceivedEntities(client.entities?.values()??[],{position:origin,radius:range,limit:48,dimension:world});
  const result=[];
  for(const {entity:e,id} of entries.entities){
    if(String(e.id)===String(client.state.entityId)||typeof e.name!=='string')continue;
    const info=client.registry?.entitiesByName?.[e.name],half=clamp((info?.width??.6)/2,.08,8);
    const baby=e.metadata?.baby?.value===true||e.metadata?.baby===true;
    const h=clamp(info?.height??1.8,.15,8)*(baby ? .5 : 1);
    const x=e.position.x-origin.x,y=e.position.y-origin.y,z=e.position.z-origin.z;
    const box=[x-half,y,z-half,x+half,y+h,z+half];
    // A just-released arrow spawns at eye height. Its collision volume
    // briefly surrounds the pinhole and must not blank the whole image.
    if(/^(?:arrow|spectral_arrow|ender_pearl|snowball|egg|trident|experience_orb)$/.test(e.name)&&
      Math.abs(x)<=half+.05&&Math.abs(z)<=half+.05&&y<=.05&&y+h>=-.05)continue;
    let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity,near=false;
    for(const X of [x-half,x+half])for(const Y of [y,y+h])for(const Z of [z-half,z+half]){
      const dot=b=>X*b[0]+Y*b[1]+Z*b[2],d=dot(basis.forward);
      if(d<=.01){near=true;continue;}
      const u=width/2+dot(basis.right)*scale/d,v=height/2-dot(basis.up)*scale/d;
      left=Math.min(left,u);right=Math.max(right,u);top=Math.min(top,v);bottom=Math.max(bottom,v);
    }
    if(left===Infinity)continue;
    if(near){left=0;right=width;top=0;bottom=height;}
    if(right<0||left>width||bottom<0||top>height)continue;
    const color=e.name==='item'?0xffda66:e.kind==='player'?0x55bded:
      e.name==='end_crystal'?0xf674e0:e.name==='ender_dragon'?0xa974ff:
      hostileEntity(e,{dimension:world})?0xed535b:e.name==='enderman'?0x663e8e:0x5fcba2;
    const label=palette.push({kind:'entity',name:e.kind==='player'?'player':e.name,id,color})-1;
    result.push({label,box,left,right,top,bottom});
  }
  return result;
}

/** A perspective RGB, range and semantic image from loaded blocks and observed entity bounds.
 * No client window, texture pack, external service or renderer is required. */
export function renderEyeFrame(client,{width=41,height=23,range=24,fov=92}={}){
  sizes(width,height,range,fov);
  const s=client.state;
  if(!finite(s?.position))return {status:'waiting'};
  const yaw=(s.yaw??0)*toRad,pitch=(s.pitch??0)*toRad;
  if(!Number.isFinite(yaw)||!Number.isFinite(pitch))throw new TypeError('Camera requires finite yaw and pitch.');
  const eyeHeight=s.swimming||s.fallFlying===true ? .4 : s.sneaking ? 1.27 : 1.62;
  const origin={...s.position,y:s.position.y+eyeHeight};
  const sy=Math.sin(yaw),cy=Math.cos(yaw),sp=Math.sin(pitch),cp=Math.cos(pitch);
  const basis={forward:[-sy*cp,-sp,cy*cp],right:[-cy,0,-sy],up:[-sy*sp,cp,cy*sp]};
  const scale=width/(2*Math.tan(fov*toRad/2)),pixels=width*height;
  const color=new Uint8Array(pixels*3),depth=new Float32Array(pixels),labels=new Uint16Array(pixels);
  const palette=[{kind:'unknown',name:'unloaded',color:0x121927},{kind:'range',name:'clear',color:0x98bfdb}];
  const cache=new Map(),types=new Map(),objects=new Map(),surfaces=new Map();
  const ox=Math.floor(origin.x),oy=Math.floor(origin.y),oz=Math.floor(origin.z);
  function read(x,y,z){
    const key=(x-ox)*16384+(y-oy)*128+z-oz;
    if(cache.has(key))return cache.get(key);
    const block=client.world.blockAt({x,y,z});
    let tile;
    if(block){
      const name=String(block.name??block.id??'').replace(/^minecraft:/,'');
      if(air.has(name))tile=null;
      else if(name){
        const liquid=name==='water'||name==='lava';
        let boxes=liquid?full:block.shapes??(block.boundingBox==='block'?full:null);
        if(boxes?.length===0 && !hazards.test(name))tile=null;
        else if(boxes||hazards.test(name)){
          if(!boxes?.length||boxes.length===1&&boxes[0].every((v,i)=>v===(i<3?0:1)))boxes=full;
          if(!types.has(name))types.set(name,palette.push({kind:'block',name,color:tint(name)})-1);
          tile={boxes,label:types.get(name)};
        }
      }
    }
    cache.set(key,tile);
    return tile;
  }
  const entities=projectEntities(client,origin,basis,width,height,scale,range,palette);
  let unknown=0,focus;
  const sectors=[Infinity,Infinity,Infinity];
  for(let row=0,index=0;row<height;row++)for(let col=0;col<width;col++,index++){
    const u=(col+.5-width/2)/scale,v=(height/2-row-.5)/scale;
    const d=1/Math.sqrt(1+u*u+v*v);
    const dx=(-sy*cp-cy*u-sy*sp*v)*d,dy=(-sp+cp*v)*d,dz=(cy*cp-sy*u+cy*sp*v)*d;
    let hit=terrainRay(origin,dx,dy,dz,read,range);
    for(const e of entities){
      if(col+.5<e.left||col+.5>e.right||row+.5<e.top||row+.5>e.bottom)continue;
      const candidate=hitBox(0,0,0,dx,dy,dz,e.box,hit.depth);
      if(candidate)hit={label:e.label,depth:candidate.depth,shade:candidate.axis===0?.82:1};
    }
    const {label,depth:distance,position}=hit;
    const entry=palette[label];
    depth[index]=distance;labels[index]=label;
    if(label===0)unknown++;
    if(label>1){
      const store=entry.kind==='entity'?objects:surfaces;
      const data=store.get(label)??{name:entry.name,...(entry.id?{id:entry.id}:{}),pixels:0,distance:Infinity,x:0,y:0};
      data.pixels++;data.x+=col+.5;data.y+=row+.5;
      if(distance<data.distance){data.distance=distance;if(position)data.position=position;}
      store.set(label,data);
      if(Math.abs(row+.5-height/2)<height*.2){
        const i=Math.min(2,Math.floor((col+.5)*3/width));
        sectors[i]=Math.min(sectors[i],distance);
      }
    }
    if(row===Math.floor(height/2)&&col===Math.floor(width/2))focus={kind:entry.kind,name:entry.name,distance:round(distance),...(position?{position}:{}),...(entry.id?{id:entry.id}:{})};
    color.set(rgb(entry.color,hit.shade*(label>1?1-.42*distance/range:1)),index*3);
  }
  // A fully hidden entity must not leak through the image's color table.
  const used=new Set(labels),remap=new Uint16Array(palette.length),visible=[];
  for(let i=0;i<palette.length;i++)if(i<2||used.has(i)){remap[i]=visible.length;visible.push(palette[i]);}
  for(let i=0;i<labels.length;i++)labels[i]=remap[labels[i]];
  const describe=store=>[...store.values()].map(t=>({...t,x:round(t.x/t.pixels/width),y:round(t.y/t.pixels/height),distance:round(t.distance)})).sort((a,b)=>a.distance-b.distance||b.pixels-a.pixels);
  const blocks=describe(surfaces);
  const summary={origin,dimension:s.dimension??null,yaw:s.yaw??0,pitch:s.pitch??0,fov,range,width,height,focus,
    unknownFraction:round(unknown/pixels),nearest:sectors.map(n=>Number.isFinite(n)?round(n):null),
    entities:describe(objects).slice(0,24),hazards:blocks.filter(b=>hazards.test(b.name)),blocks:blocks.slice(0,20)};
  return {status:'ready',width,height,color,depth,labels,palette:visible,summary};
}

export function createEyeSensor(client,{clock=Date.now,intervalMs=150,width=27,height=15,range=20,fov=92}={}){
  sizes(width,height,range,fov);
  if(typeof clock!=='function'||!Number.isInteger(intervalMs)||intervalMs<0||intervalMs>2000)throw new Error('Invalid eye sampling interval.');
  let latest=null,at=-Infinity,revision,frames=0;
  function clear(){latest=null;at=-Infinity;revision=undefined;}
  return {
    read(){
      const now=clock(),s=client.state;
      if(!finite(s?.position)){clear();return null;}
      if(latest?.dimension!==s.dimension||now<at)clear();
      if(latest && now-at<intervalMs && revision===client.world.revision &&
          latest.yaw===(s.yaw??0)&&latest.pitch===(s.pitch??0)&&
          Math.hypot(s.position.x-latest.origin.x,s.position.z-latest.origin.z)<.15 &&
          Math.abs(s.position.y-(latest.feetY??s.position.y))<.15)return structuredClone(latest);
      const frame=renderEyeFrame(client,{width,height,range,fov}),dt=(now-at)/1000;
      if(latest&&dt>=.04&&dt<=1)for(const e of frame.summary.entities){
        const prev=latest.entities.find(p=>p.id===e.id&&p.name===e.name);
        if(prev)e.closingSpeed=round((prev.distance-e.distance)/dt);
      }
      latest={...frame.summary,feetY:s.position.y};at=now;revision=client.world.revision;frames++;
      return structuredClone(latest);
    },
    snapshot:()=>({frames,at:latest?at:null,view:structuredClone(latest)}),clear
  };
}

const word = n => {const b=Buffer.alloc(4);b.writeUInt32BE(n);return b;};
function chunk(type,data){
  const raw=Buffer.concat([Buffer.from(type),data]);
  return Buffer.concat([word(data.length),raw,word(crc32(raw))]);
}
/** Compact pixel inspection for a remote view of the same image. A sample
 * is two unsigned 16-bit little-endian values: label and distance in cm. */
export function eyeFrameMap(frame){
  if(frame?.status!=='ready')throw new TypeError('Expected a ready eye frame.');
  sizes(frame.width,frame.height,frame.summary?.range,frame.summary?.fov);
  const n=frame.width*frame.height;
  if(!(frame.labels instanceof Uint16Array)||frame.labels.length!==n||
     !(frame.depth instanceof Float32Array)||frame.depth.length!==n||
     !Array.isArray(frame.palette)||frame.palette.length>n+2)throw new TypeError('Invalid eye frame planes.');
  const legend=frame.palette.map(({kind,name})=>({kind,name}));
  const bytes=Buffer.alloc(4*n);
  for(let i=0;i<n;i++){
    const label=frame.labels[i],distance=frame.depth[i];
    if(!legend[label]||!Number.isFinite(distance)||distance<0||distance>frame.summary.range+.001)throw new TypeError('Invalid eye frame sample.');
    bytes.writeUInt16LE(label,i*4);
    bytes.writeUInt16LE(label===0?0:Math.round(distance*100),i*4+2);
  }
  return {legend,samples:bytes.toString('base64')};
}

/** In-memory PNG for dashboards and explicit opt-in multimodal requests. */
export function eyeFramePNG(frame,{depth=false}={}){
  if(frame?.status!=='ready')throw new Error('The camera has no frame.');
  const {width,height}=frame;
  sizes(width,height,frame.summary?.range,frame.summary?.fov);
  if(!(frame.color instanceof Uint8Array)||frame.color.length!==width*height*3||!(frame.depth instanceof Float32Array)||frame.depth.length!==width*height)throw new Error('Invalid eye frame buffers.');
  const image=Buffer.alloc((width*3+1)*height);
  for(let y=0;y<height;y++){
    const out=y*(width*3+1)+1;
    if(!depth)image.set(frame.color.subarray(y*width*3,(y+1)*width*3),out);
    else for(let x=0;x<width;x++){
      const i=y*width+x;
      const light=frame.labels[i]===0?0:clamp(Math.round(255*(1-frame.depth[i]/frame.summary.range)),0,255);
      image.fill(light,out+x*3,out+x*3+3);
    }
  }
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),
    chunk('IHDR',Buffer.concat([word(width),word(height),Buffer.from([8,2,0,0,0])])),
    chunk('IDAT',deflateSync(image,{level:3})),chunk('IEND',Buffer.alloc(0))]);
}
