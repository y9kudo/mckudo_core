import {visibleWaterSource} from '../packages/omconnect/src/water.js';
import {isAir,isFullBlock} from './navigation.js';

const key=q=>[q.x,q.y,q.z].join('/');
const d=(p,q)=>Math.hypot(p.x-q.x,p.y-q.y,p.z-q.z);
const sides=[[1,0],[0,1],[-1,0],[0,-1]];
/** Prefer a nearby visible source. If it is too far, approach a dry bank
 * while leaving an uninterrupted line for the bucket ray. */
export function createWaterSupply({client,clock=Date.now}){
  let pending=false,last=-Infinity,sites=[],recent=null;
  const ignored=new Map(),read=p=>client.world.blockAt(p);
  const valid=q=>read(q)?.name==='water'&&Number(read(q).getProperties?.().level)===0&&
    (ignored.get(key(q))??0)<=clock();
  function search(p){
    if(pending||clock()-last<3500||!client.world.findBlocks)return;
    pending=true;last=clock();
    Promise.resolve(client.world.findBlocks({names:['water'],position:p,radius:36,count:224}))
      .then(r=>{sites=r.blocks.filter(b=>b.name==='minecraft:water').map(b=>b.position);})
      .catch(()=>{sites=[];}).finally(()=>{pending=false;});
  }
  function react(o){
    if(!o.inventory?.['minecraft:bucket']||o.inventory['minecraft:water_bucket']||o.dimension!=='minecraft:overworld'||
      o.self.onGround===false||!o.self.position||o.self.health<10)return null;
    const p=o.self.position;
    const c={x:Math.floor(p.x),y:Math.floor(p.y),z:Math.floor(p.z)};
    for(const dy of [-1,0,-2,1])for(let dx=-3;dx<=3;dx++)for(let dz=-3;dz<=3;dz++){
      const q={x:c.x+dx,y:c.y+dy,z:c.z+dz};
      if(valid(q)&&visibleWaterSource(client,q)){
        recent=q;
        return {priority:12,action:{skill:'fillWaterBucket',args:q},reason:'Collect source water for fall protection.'};
      }
    }
    search(c);
    for(const source of sites){
      if(Math.abs(p.y-source.y)>6||d(p,source)>36||!valid(source)||!isAir(read({...source,y:source.y+1})))continue;
      for(const [dx,dz] of sides)for(const dy of [1,0]){
        const q={x:source.x+dx,y:source.y+dy,z:source.z+dz};
        if(d(p,q)<1.3||!isFullBlock(read({...q,y:q.y-1}))||!isAir(read(q))||!isAir(read({...q,y:q.y+1})))continue;
        const view={world:client.world,protection:client.protection,state:{...client.state,position:{x:q.x+.5,y:q.y,z:q.z+.5}}};
        if(!visibleWaterSource(view,source))continue;
        recent=source;
        return {priority:12,action:{skill:'navigate',args:{...q,range:0,bridge:false,excavate:false,sprintJump:false,maxDrop:2}},
          reason:'Approach a dry bank within reach of a water source.'};
      }
    }
    return null;
  }
  return {react,recordResult(event){
    if(event.outcome==='failure'&&recent){
      if(ignored.size>=128)ignored.delete(ignored.keys().next().value);
      ignored.set(key(recent),clock()+30000);
    }
    recent=null;
  }};
}
