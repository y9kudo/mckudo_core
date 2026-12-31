import {isFullBlock} from './navigation.js';

const offsets=[];
for(let x=-9;x<=9;x++)for(let z=-9;z<=9;z++)for(const y of [0,-1,1,-2,2,-3,3,-4]){
  offsets.push({x,y,z,cost:x*x+z*z+y*y*3});
}
offsets.sort((a,b)=>a.cost-b.cost);
const empty=b=>/^(?:minecraft:)?(?:air|cave_air|void_air)$/.test(b?.name??b?.id);
const ground=b=>isFullBlock(b)&&!/(?:_leaves|_log|_stem|mushroom_block|mushroom_stem)$/.test(b.name??b.id);

export function portalWorkPosition(site,position,getBlock){
  const {origin,axis}=site,dx=axis==='x'?1:0,dz=1-dx;
  let best,cost=Infinity;
  for(const sign of [-1,1])for(const i of [1,2]){
    const x=origin.x+dx*i+sign*dz,z=origin.z+dz*i+sign*dx,y=origin.y;
    if(!ground(getBlock({x,y:y-1,z}))||![0,1,2,3].every(h=>empty(getBlock({x,y:y+h,z}))))continue;
    const d=Math.hypot(position.x-x-.5,position.z-z-.5);
    if(d<cost){best={x,y,z};cost=d;}
  }
  return best;
}

/** Search around the player for an observed 4-by-5 opening, a continuous
 * foundation and room to stand and jump through the two central columns. */
export function findPortalSite({position,getBlock,axis,excluded}){
  if(!position||typeof getBlock!=='function')return null;
  const here={x:Math.floor(position.x),y:Math.floor(position.y),z:Math.floor(position.z)};
  const cache=new Map();
  const read=(x,y,z)=>{
    const key=(x+12)*1024+(z+12)*32+y+8;
    if(!cache.has(key))cache.set(key,getBlock({x:here.x+x,y:here.y+y,z:here.z+z}));
    return cache.get(key);
  };
  const axes=axis?[axis]:['x','z'];
  for(const {x,y,z} of offsets){
    if(!ground(read(x,y-1,z))||!empty(read(x,y,z)))continue;
    nextAxis:for(const orientation of axes){
      const dx=orientation==='x'?1:0,dz=1-dx;
      for(let i=-1;i<=2;i++){
        const bx=x+i*dx,bz=z+i*dz;
        if(bx===0&&bz===0||!ground(read(bx,y-1,bz)))continue nextAxis;
        for(let h=0;h<5;h++)if(!empty(read(bx,y+h,bz)))continue nextAxis;
      }
      side:for(const sign of [-1,1]){
        for(let i=0;i<=1;i++){
          const bx=x+i*dx+sign*dz,bz=z+i*dz+sign*dx;
          if(!ground(read(bx,y-1,bz)))continue side;
          for(let h=0;h<=3;h++)if(!empty(read(bx,y+h,bz)))continue side;
        }
        const origin={x:here.x+x-dx,y:here.y+y,z:here.z+z-dz};
        if(!excluded?.(origin,orientation))return {origin,axis:orientation};
      }
    }
  }
  return null;
}
