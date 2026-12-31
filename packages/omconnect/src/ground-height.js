// Route coordinates are integer air cells. Physics reports the collision
// surface, which is one eighth of a block lower on observed soul sand.
export function soulSandOffset(block){
  const name=block?.name||block?.id;
  return (name==='soul_sand'||name==='minecraft:soul_sand')&&block.boundingBox==='block'&&
    Array.isArray(block.shapes)&&block.shapes.length===1&&
    block.shapes[0]?.length===6&&block.shapes[0].every((v,i)=>v===[0,0,0,1,.875,1][i]) ? .125 : 0;
}
export function walkingCell(position,getBlock){
  const cell={x:Math.floor(position.x),y:Math.floor(position.y),z:Math.floor(position.z)};
  if(Math.abs(position.y-cell.y-.875)<1e-5&&soulSandOffset(getBlock(cell)))cell.y++;
  return cell;
}
