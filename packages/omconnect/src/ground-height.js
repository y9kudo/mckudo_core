// Route coordinates are integer air cells. Physics reports the collision
// surface, which is one eighth of a block lower on observed soul sand.
export function soulSandOffset(block){
  const name=block?.name||block?.id;
  return (name==='soul_sand'||name==='minecraft:soul_sand')&&block.boundingBox==='block'&&
    Array.isArray(block.shapes)&&block.shapes.length===1&&
    block.shapes[0]?.length===6&&block.shapes[0].every((v,i)=>v===[0,0,0,1,.875,1][i]) ? .125 : 0;
}
// A player waking in a tight room can be standing on the 9/16-high
// mattress. Only accept a confirmed empty bed with that collision top.
export function bedOffset(block){
  if(!/_bed$/.test(block?.name??'')||block.boundingBox!=='block'||
     block.getProperties?.().occupied!==false||!Array.isArray(block.shapes))return 0;
  const top=9/16;
  if(!block.shapes.every(s=>s.length===6&&s[4]===top))return 0;
  const area=block.shapes.reduce((n,s)=>n+(s[3]-s[0])*(s[5]-s[2]),0);
  return area===1?1-top:0;
}
const rises={
  east:{x:1,z:0,top:[.5,.5,0,1,1,1]},west:{x:-1,z:0,top:[0,.5,0,.5,1,1]},
  south:{x:0,z:1,top:[0,.5,.5,1,1,1]},north:{x:0,z:-1,top:[0,.5,0,1,1,.5]}
};
// Only the straight, dry, two-tread collision shape has a predictable
// full-height contact at the centre and half-block risers along one axis.
export function stairRise(block){
  if(!block?.name?.endsWith('_stairs')||block.boundingBox!=='block'||block.shapes?.length!==2)return null;
  const p=block.getProperties?.(),rise=rises[p?.facing];
  if(!rise?.top||p.shape!=='straight'||p.half!=='bottom'||p.waterlogged!==false)return null;
  const matches=shape=>block.shapes.some(s=>s.length===6&&s.every((n,i)=>n===shape[i]));
  return matches([0,0,0,1,.5,1])&&matches(rise.top)?rise:null;
}
export function stairEdge(from,to,dx,dy,dz){
  const a=stairRise(from),b=stairRise(to);
  if(!a&&!b)return true;
  if(Math.abs(dx)+Math.abs(dz)!==1||Math.abs(dy)>1)return false;
  const dot=s=>s.x*dx+s.z*dz;
  if(dy===0)return a?!b&&dot(a)===1:dot(b)===-1;
  return !!(dy>0?b:a)&&(!a||dot(a)===dy)&&(!b||dot(b)===dy);
}
export function walkingCell(position,getBlock){
  const cell={x:Math.floor(position.x),y:Math.floor(position.y),z:Math.floor(position.z)};
  if(Math.abs(position.y-cell.y-.875)<1e-5&&soulSandOffset(getBlock(cell)))cell.y++;
  else if(Math.abs(position.y-cell.y-9/16)<1e-5&&bedOffset(getBlock(cell)))cell.y++;
  else if(Math.abs(position.y-cell.y-.5)<1e-5&&stairRise(getBlock(cell)))cell.y++;
  return cell;
}
