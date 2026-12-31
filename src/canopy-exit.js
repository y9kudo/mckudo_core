import {isAir,isFullBlock,planRouteToAny} from '../packages/omconnect/src/navigation.js';

const tree=block=>/_(?:leaves|log|wood|stem|hyphae)$/.test(block?.name??'');
const ground=block=>/^(?:grass_block|dirt|coarse_dirt|rooted_dirt|podzol|mycelium|stone|moss_block|sand|gravel|snow_block)$/.test(block?.name??'');

/** Respawn can leave the agent on a tree with no one-block descent.
 * Take a checked walk to ground or a lower canopy before mining stone.
 */
export function planCanopyExit({position,getBlock,occupied,canDig,blocked}){
  const start={x:Math.floor(position.x),y:Math.floor(position.y),z:Math.floor(position.z)};
  if(!tree(getBlock({...start,y:start.y-1})))return null;
  const soil=[],ledges=[];
  for(let r=1;r<=9;r++)for(let dx=-r;dx<=r;dx++)for(let dz=-r;dz<=r;dz++){
    if(Math.max(Math.abs(dx),Math.abs(dz))!==r)continue;
    const p={x:start.x+dx,z:start.z+dz};
    for(let y=start.y-2;y>=start.y-11;y--){
      const b=getBlock({...p,y});
      if(!b)break;
      if(!isFullBlock(b)||!isAir(getBlock({...p,y:y+1}))||!isAir(getBlock({...p,y:y+2})))continue;
      const q={...p,y:y+1};
      if(occupied(q)||blocked(q))continue;
      if(ground(b))soil.push(q);
      else if(tree(b))ledges.push(q);
      break;
    }
  }
  for(const candidates of [soil,ledges]){
    if(!candidates.length)continue;
    const goals=candidates.slice(0,64);
    const route=planRouteToAny({start,goals,getBlock,occupied,maxDrop:3,maxDistance:15,maxNodes:450});
    if(route.status==='planned'&&route.steps.length){
      return {skill:'navigate',args:{...route.selectedGoal,range:0,bridge:false,excavate:false,sprintJump:false,maxDrop:3}};
    }
  }
  for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){
    const face={x:start.x+dx,y:start.y-1,z:start.z+dz},leaf=getBlock(face);
    if(!leaf?.name?.endsWith('_leaves')||!canDig(face)||occupied(face)||
       !isAir(getBlock({...face,y:face.y+1}))||!isAir(getBlock({...face,y:face.y+2})))continue;
    for(let y=face.y-1;y>=face.y-3;y--){
      const b=getBlock({...face,y});
      if(isAir(b))continue;
      if(isFullBlock(b)&&(tree(b)||ground(b))&&!blocked({...face,y:y+1}))
        return {skill:'dig',args:{...face,block:'minecraft:'+leaf.name,dropRequired:false}};
      break;
    }
  }
  return null;
}
