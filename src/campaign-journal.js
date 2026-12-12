import {confirmedReturn} from './expedition-evidence.js';

/** Progress is a change in game evidence, not elapsed timer or repeated successful waits. */
export function createCampaignJournal({clock=Date.now,stallAfterMs=120000,maxEntries=128,objective='enter-end'}={}){
  if(typeof clock!=='function'||!Number.isInteger(stallAfterMs)||stallAfterMs<1000||stallAfterMs>3600000||!Number.isInteger(maxEntries)||maxEntries<1||maxEntries>1024||!['enter-end','defeat-dragon','visit-nether','exit-end'].includes(objective))throw new Error("Campaign journal: Uncorrect settings.");
  const startedAt=clock();let progressAt=startedAt,stage=null,fingerprint=null,last=null;const entries=[];
  let verticalScope, lastY;
  const landings=new Set();
  const observe=({scenario,self,inventory={},endgame={}})=>{
    const now=clock();
    // A return climb can retrace a descent. Credit each grounded level once in
    // each direction, independently of inventory churn and horizontal movement.
    const scope=JSON.stringify([scenario.current,self.dimension]);
    if(scope!==verticalScope){verticalScope=scope;lastY=undefined;landings.clear();}
    const y=self.health>0 && self.onGround!==false && Number.isFinite(self.position?.y)
      ? Math.floor(self.position.y) : undefined;
    let vertical=false;
    if(y!==undefined){
      if(lastY!==undefined && lastY!==y){
        const id=Math.sign(y-lastY)+'/'+y;
        if(landings.size<2048 && !landings.has(id)){landings.add(id);vertical=true;}
      }
      lastY=y;
    }
    const next=JSON.stringify([scenario.current,scenario.completed,self.dimension,Object.entries(inventory).filter(([,n])=>n>0).sort(([a],[b])=>a.localeCompare(b)),(endgame.crystals??[]).map(c=>c.entityId).sort(),endgame.dragonDeath?.confirmed===true]);
    if(next!==fingerprint || vertical){
      fingerprint=next;
      progressAt=now;
      entries.push({at:now,stage:scenario.current,completed:[...scenario.completed],dimension:self.dimension,...(y!==undefined?{y}:{})});
      if(entries.length>maxEntries)entries.shift();
    }
    stage=scenario.current;
    const dragon = endgame.dragonDeath?.confirmed === true && endgame.dragonDeath?.ownDamageConfirmed === true;
    const proof = objective === 'exit-end'
      ? confirmedReturn(endgame) && self.dimension === 'minecraft:overworld' && self.health > 0
      : objective === 'defeat-dragon' ? dragon : self.dimension === (objective==='visit-nether'?'minecraft:the_nether':'minecraft:the_end');
    last={objective,stage,reason:scenario.reason??'',elapsedMs:Math.max(0,now-startedAt),idleMs:Math.max(0,now-progressAt),status:self.health<=0?'dead':scenario.status==='completed'?(proof?'completed':'unverified'):now-progressAt>=stallAfterMs?'stalled':scenario.status==='blocked'?'blocked':'running',goalConfirmed:scenario.status==='completed'&&proof};
    return snapshot();
  };
  const snapshot=()=>structuredClone({...last,objective,stage,entries});
  return {observe,snapshot};
}
