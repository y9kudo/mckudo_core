import {isAir,isFullBlock} from './navigation.js';
import {fluidAt} from './environment.js';

const directions=[[1,0],[-1,0],[0,1],[0,-1]];
const above=(q,dy)=>({...q,y:q.y+dy});
const dry=b=>isAir(b)&&!fluidAt(b);
const still=b=>b&&(b.name==='water'||/^(?:kelp|kelp_plant|seagrass|tall_seagrass)$/.test(b.name)&&
  (b.boundingBox==='empty'||b.shapes?.length===0))&&fluidAt(b)?.level===0;
const flat=b=>isFullBlock(b)&&!fluidAt(b)&&!['slime_block','honey_block'].includes(b.name);
const open=(p,read)=>[0,1,2].every(dy=>dry(read(above(p,dy))));

// The widest part of the entry is the drift before the swimmer
// resurfaces. Reserve a three-wide corridor for the full descent.
function clearEntry({start,dx,dz,drop},read,occupied){
  const length=drop<=4?8:drop<=9?10:13,depth=drop<=4?5:drop<=9?7:9;
  for(let n=1;n<=length;n++)for(let side=-1;side<=1;side++){
    const x=start.x+dx*n+dz*side,z=start.z+dz*n-dx*side;
    for(let y=start.y+2;y>=start.y-drop-depth;y--){
      const q={x,y,z};
      if(occupied(q)||!(y<start.y-drop?still(read(q)):dry(read(q))))return false;
    }
  }
  return true;
}

function controlled(position,velocity,dx,dz){
  if(!velocity||Math.abs(velocity.y)>.09||!['x','z'].every(k=>Math.abs(position[k]-Math.floor(position[k])-.5)<=.32))return false;
  const forward=dx*velocity.x+dz*velocity.z;
  return forward>=-.08&&forward<=.19&&Math.abs(dz*velocity.x-dx*velocity.z)<=.045;
}

// At walking speed in water this leaves time for a descent and a turn
// within the expedition's one-minute action budget.
const maxLength=80;
const along=(p,x,z,n)=>({x:p.x+x*n,y:p.y,z:p.z+z*n});

/** Find safe shorelines across fully observed strips of still water.
 * The y coordinate is the dry landing height, one above the water blocks. */
export function surfaceLanes(position,read,occupied=()=>false,velocity=null){
  const p={x:Math.floor(position.x),y:Math.floor(position.y),z:Math.floor(position.z)};
  for(let n=0;n<10&&still(read(p));n++)p.y++;
  const bottom=read(above(p,-1)),wet=still(bottom),lanes=[];
  if((!wet&&!flat(bottom))||!open(p,read))return {wet,lanes};
  for(const [dx,dz] of directions){
    const water=wet?[p]:[];
    // A short bridge is one block above the waterline. The far side
    // must still be level with the water for a reliable walkout.
    const edge={x:p.x+dx,y:p.y-1,z:p.z+dz};
    let down=0;
    if(!wet&&dry(read(edge))){
      const limit=controlled(position,velocity,dx,dz)?20:1;
      while(down<limit&&dry(read(above(edge,-down))))down++;
      if(!still(read(above(edge,-down))))continue;
    }
    const entry=down>1?{start:p,dx,dz,drop:down}:null;
    let checked=false;
    const finish=(channel,bank,turn)=>{
      if(!channel.length)return;
      if(entry&&!checked&&!clearEntry(entry,read,occupied))return;
      checked=true;
      lanes.push({water:channel.slice(),bank,entry,turn});
    };
    for(let n=1;n<=maxLength;n++){
      const q={x:p.x+dx*n,y:p.y-down,z:p.z+dz*n};
      const base=read(above(q,-1));
      if(!still(base)&&!flat(base)||occupied(q)||!open(q,read))break;
      if(!still(base)){finish(water,q);break;}
      water.push(q);
      if(n%16||n>=maxLength)continue;
      // Only turn where the swimmer can brake without grazing a wall.
      const corner=[];
      for(let x=-1;x<=1;x++)for(let z=-1;z<=1;z++)corner.push(along(q,x,z,1));
      if(corner.some(a=>!still(read(above(a,-1)))||!open(a,read)||occupied(a)))continue;
      for(const sign of [-1,1]){
        const side=water.slice();
        for(let j=1;j<=maxLength-n;j++){
          const next=along(q,sign*dz,sign*dx,j),base=read(above(next,-1));
          if(!still(base)&&!flat(base)||occupied(next)||!open(next,read))break;
          if(!still(base)){finish(side,next,q);break;}
          side.push(next);
        }
      }
    }
  }
  return {wet,lanes};
}

/** Cross at the surface with the normal movement controls. The executor
 * reconstructs the strip from current blocks, even for a caller-supplied goal. */
export async function swimSurface(c,goal,signal,dive=false){
  const read=p=>c.world.blockAt(p);
  const match=p=>p.x===goal?.x&&p.y===goal?.y&&p.z===goal?.z;
  const people=()=>[...c.entities?.values()??[]].filter(e=>e.kind==='player'&&e.position&&String(e.id)!==String(c.state.entityId));
  let players=people();
  const occupied=q=>players.some(e=>Math.abs(e.position.x-q.x-.5)<.85&&
    Math.abs(e.position.z-q.z-.5)<.85&&Math.abs(e.position.y-q.y)<1.9);
  const allowed=dive&&c.state.health>=14&&(c.selfMetadata?.air_supply??300)>=200;
  const {lanes,wet}=surfaceLanes(c.state.position,read,occupied,allowed?c.state.velocity:null);
  const lane=lanes.find(l=>match(l.bank));
  if(!lane||!wet&&!c.state.onGround)throw new Error('No observed surface crossing to this bank.');
  const {water,bank,entry,turn}=lane;
  const deep=!!entry||wet&&c.state.position.y<bank.y-1.6;
  let surfaced=!deep;
  const center=q=>({x:q.x+.5,y:q.y,z:q.z+.5});
  let turning=!!turn;
  const timeoutMs=Math.min(57000,(deep?9000:5000)+water.length*1100);
  try{
    await c.waitFor(()=>{
      signal.throwIfAborted();
      const p=c.state.position;
      if(turning&&Math.hypot(turn.x+.5-p.x,turn.z+.5-p.z)<.23&&
        Math.hypot(c.state.velocity.x,c.state.velocity.z)<.06)turning=false;
      const target=center(turning?turn:bank),dx=target.x-p.x,dz=target.z-p.z,d=Math.hypot(dx,dz);
      if(!(c.state.health>0))throw new Error('Agent died during the crossing.');
      if(entry&&c.state.onGround&&p.y>=entry.start.y){
        players=people();
        if(!clearEntry(entry,read,occupied))throw new Error('The water entry changed before departure.');
      }
      if(!flat(read(above(bank,-1)))||!open(bank,read)||
         !water.every(q=>still(read(above(q,-1)))&&open(q,read)))
        throw new Error('Surface crossing changed. Recheck both banks.');
      if(!turning&&d<.35&&c.state.onGround&&Math.abs(p.y-bank.y)<.02)return true;
      if(!surfaced&&p.y>=bank.y-1.25&&p.y<bank.y&&c.state.velocity?.y>0)surfaced=true;
      if((c.selfMetadata?.air_supply??300)<=60||p.y<bank.y-(surfaced?1.6:10))throw new Error('Surface crossing lost air clearance.');
      const pace=!surfaced&&p.y<bank.y-1.25?0:Math.min(1,d*2)/Math.max(.01,d);
      c.lookAt({...target,y:target.y+1.2},{signal});
      c.control={x:dx*pace,z:dz*pace,jump:p.y<bank.y-.001,sneak:false,sprint:false};
      return false;
    },{signal,event:'physics',timeoutMs});
    return {ok:true,mode:'swim',position:{...c.state.position},visited:water.length};
  }finally{c.stopMovement();}
}
