import { createDefenseReactor } from './survival.js';
import {shieldThreat} from '../packages/omconnect/src/shield-threats.js';
import {recoveryMeal} from './needs.js';
export { weaponProfile, chooseWeapon, combatDecision } from '../packages/omconnect/src/combat.js';

export function createCombatReactor(options = {}) {
  const ignoredEntities = options.ignoredEntities ?? ['ender_dragon'];
  if (!Array.isArray(ignoredEntities) || ignoredEntities.some(n => typeof n !== 'string')) throw new Error("ignoredEntities: List of names of entities.");
  const ranged=options.ranged??true,rangedDistance=options.rangedDistance??8;
  if(typeof ranged!=='boolean'||!Number.isFinite(rangedDistance)||rangedDistance<4||rangedDistance>24)throw new Error('Combat: ranged must be boolean and rangedDistance must be 4–24.');
  const defense = createDefenseReactor(options);
  const focusMs=options.focusMs??600,switchMargin=options.switchMargin??1.5;
  if(!Number.isInteger(focusMs)||focusMs<0||focusMs>2000||!Number.isFinite(switchMargin)||switchMargin<0||switchMargin>4)throw new Error('Combat focus: 0–2000 ms and switchMargin 0–4.');
  const clock=options.clock??Date.now,failed=new Map(),rangedBlocked=new Map(),retreatBlocked=new Map(),waterAttempted=new Map();let latest=null,selected=null,focus=null,focusUntil=0,focusAt=0;
  const distance=(a,b)=>a&&b?Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z):Infinity;
  let pursuit=null;
  const reactor={ id: 'overmind:combat', apiVersion: 1, preempt: true, failureScope:'action',
    react(observation) {
      latest=observation;
      const shieldAvailable=observation.self?.shield===true||observation.self?.shieldAvailable===true||(observation.inventory?.['minecraft:shield']||0)>0;
      const explosive=defense.react({...observation,entities:observation.entities?.filter(e=>e.name==='creeper'&&distance(e.position,observation.self?.position)<=5)});
      const urgentEscape=options.pathRetreat===true&&!!explosive.action;
      if(!urgentEscape&&shieldAvailable&&observation.self?.health>0&&!observation.self.shieldDisabled){
        const incoming=shieldThreat(observation.self,observation.entities??[]);
        if(incoming){selected={skill:'guard',args:{reactive:true,durationMs:2000,yieldToCreeper:options.pathRetreat===true}};return {priority:1000,action:selected,reason:incoming.anticipating?'Raise the shield before the observed aimed bow releases.':'Intercept an incoming projectile, independently of retaliation.'};}
      }
      for(const [id,block] of rangedBlocked)if(clock()>=block.until||block.dimension!==observation.dimension)rangedBlocked.delete(id);
      for(const [id,block] of retreatBlocked)if(clock()>=block.until||block.dimension!==observation.dimension||distance(block.self,observation.self?.position)>=3)retreatBlocked.delete(id);
      const surfaceRetreat=options.pathRetreat===true&&observation.dimension==='minecraft:overworld';
      // A patrol can keep shooting during a pursuit. Start breaking line
      // of sight while there is still time to recover behind cover.
      if(surfaceRetreat&&!urgentEscape&&observation.self?.health>0&&observation.self.position){
        const p=observation.self.position,seen=observation.entities??[];
        const archers=seen.filter(e=>e.kind!=='player'&&e.id!=null&&e.hostile===true&&e.visible===true&&
          ['pillager','skeleton','stray','bogged'].includes(e.name)&&distance(e.position,p)<=20);
        if(new Set(archers.map(e=>String(e.id))).size>=2&&
           !seen.some(e=>e.hostile&&e.visible!==false&&distance(e.position,p)<=3.5)){
          const gunner=archers.filter(e=>observation.combat?.attackers?.some(a=>
            String(a.entityId)===String(e.id)&&a.hits>0&&clock()>=a.lastHitAt&&clock()-a.lastHitAt<=6000))
            .sort((a,b)=>distance(a.position,p)-distance(b.position,p))[0];
          if(gunner){
            selected={skill:'evade',args:{from:{...gunner.position},entityId:String(gunner.id),seekCover:true,digEscape:true}};
            return {action:selected,priority:990,reason:'Break the line of fire of multiple ranged attackers.'};
          }
        }
      }
      const canRecover=surfaceRetreat&&recoveryMeal(observation);
      const entities=observation.entities?.filter(e=>{
        if(ignoredEntities.includes(e.name))return false;
        // A hit remains in combat memory for several seconds after taking
        // cover. A known wall now blocks this archer. New shots, visible
        // threats and nearby explosives still take precedence.
        if(canRecover&&e.kind!=='player'&&['skeleton','stray','bogged','pillager'].includes(e.name)&&
           e.visible===false&&e.visibilityReason==='blocked'&&e.position&&distance(e.position,observation.self.position)>=8)return false;
        // A transient aim failure must not hide an immediately reachable hostile mob.
        const f=failed.get(String(e.id));if(!f)return true;
        if(e.kind!=='player'&&e.hostile===true&&e.visible===true&&distance(e.position,observation.self?.position)<=3.5&&f.transientAim)return true;
        const newHit=(observation.combat?.attackers||[]).some(a=>String(a.entityId)===String(e.id)&&a.lastHitAt>f.at);
        if(clock()>=f.until||f.dimension!==observation.dimension||newHit||distance(f.target,e.position)>=2||distance(f.self,observation.self?.position)>=2){failed.delete(String(e.id));return true;}
        return observation.self?.health==null||observation.self.health<=(options.retreatHealth??8)||e.name==='creeper';
      });
      let response = defense.react({ ...observation, entities });
      if(explosive.action)response=explosive;
      const next=entities?.find(e=>String(e.id)===String(response.action?.args.entityId));
      if(focus?.dimension===observation.dimension&&clock()<focusUntil&&next&&String(next.id)!==focus.id){
        const current=entities.find(e=>String(e.id)===focus.id),hit=(observation.combat?.attackers||[]).some(a=>String(a.entityId)===String(next.id)&&a.lastHitAt>focusAt);
        const emergency=next.name==='creeper'&&distance(next.position,observation.self?.position)<=5||hit;
        if(current&&!emergency&&current.visible!==false&&distance(current.position,observation.self?.position)<=distance(next.position,observation.self?.position)+switchMargin){
          const held=defense.react({...observation,entities:[current]});if(held.action)response=held;
        }
      }
      const chosen=response.action?.args.entityId;
      if(chosen!=null&&(!focus||focus.id!==String(chosen)||focus.dimension!==observation.dimension)){focus={id:String(chosen),dimension:observation.dimension};focusAt=clock();focusUntil=focusAt+focusMs;}
      if(chosen==null)focus=null;
      selected=response.action?{ skill: 'combat', args: { ...response.action.args, allowPlayer: options.attackPlayers === true, retreatHealth: options.retreatHealth ?? 8, durationMs: 400 } }:null;
      const threat=selected&&entities?.find(e=>String(e.id)===String(selected.args.entityId));
      const inventory=observation.inventory??{},hasMelee=Object.entries(inventory).some(([id,n])=>n>0&&/_(?:sword|axe)$/.test(id));
      const hasRanged=(inventory['minecraft:bow']||inventory['minecraft:crossbow'])&&(inventory['minecraft:arrow']||inventory['minecraft:spectral_arrow']||inventory['minecraft:tipped_arrow']);
      const unprepared=options.pathRetreat===true&&!hasMelee&&!(hasRanged&&threat&&distance(threat.position,observation.self.position)>=rangedDistance);
      const blockedRetreat=threat&&retreatBlocked.has(String(threat.id));
      const canShoot=ranged&&threat&&threat.blocking!==true&&!rangedBlocked.has(String(threat.id));
      if(canShoot&&threat?.visible===true&&observation.self?.health>(options.retreatHealth??8)&&distance(threat.position,observation.self.position)>=rangedDistance){
        const inventory=observation.inventory??{},weapon=inventory['minecraft:bow']?'bow':inventory['minecraft:crossbow']?'crossbow':null;
        if(weapon&&(inventory['minecraft:arrow']||inventory['minecraft:spectral_arrow']||inventory['minecraft:tipped_arrow']))selected={skill:'shoot',args:{entityId:String(threat.id),weapon,chargeTicks:20,allowPlayer:options.attackPlayers===true,minDistance:Math.max(3,rangedDistance-2),retreatHealth:options.retreatHealth??8}};
      }
      if(threat?.position&&observation.self?.health>(options.retreatHealth??8)&&threat.visible!==false){
        const flying=['ghast','phantom','blaze','vex'].includes(threat.name)||threat.position.y-observation.self.position.y>3;
        const weapon=canShoot?((observation.inventory?.['minecraft:bow']||0)>0?'bow':(observation.inventory?.['minecraft:crossbow']||0)>0?'crossbow':null):null;
        if(flying&&distance(threat.position,observation.self.position)>3.5){if(weapon&&(observation.inventory?.['minecraft:arrow']||observation.inventory?.['minecraft:spectral_arrow']||observation.inventory?.['minecraft:tipped_arrow']))selected={skill:'shoot',args:{entityId:String(threat.id),weapon,chargeTicks:20,allowPlayer:options.attackPlayers===true}};
          else if(options.pathRetreat===true)selected={skill:'evade',args:{from:{...threat.position},entityId:String(threat.id),seekCover:true,digEscape:true}};
          else selected=null;}
      }
      if(options.pathRetreat===true&&threat?.position&&(unprepared&&selected?.skill!=='shoot'||observation.self?.health==null||observation.self.health<=(options.retreatHealth??8)||threat.name==='creeper')){
        // Reaching the end of a retreat is not proof that a fast mob
        // stopped chasing. Counter at arm's length without pursuing it.
        const close=distance(threat.position,observation.self.position);
        const caught=unprepared&&close<=2.85&&threat.visible===true&&threat.hostile&&threat.kind!=='player'&&
          ['spider','cave_spider','zombie','zombie_villager','drowned','husk'].includes(threat.name)&&
          pursuit?.id===String(threat.id)&&pursuit.dimension===observation.dimension&&pursuit.count>=2&&
          clock()>=pursuit.at&&clock()-pursuit.at<=6000&&
          observation.combat?.attackers?.some(a=>String(a.entityId)===String(threat.id)&&a.hits>0);
        if(caught||blockedRetreat&&threat.name!=='creeper'&&close<=3.5)selected={skill:'combat',args:{entityId:threat.id,maxDistance:caught?3:3.5,allowPlayer:!caught&&options.attackPlayers===true,retreatHealth:0,durationMs:400,critical:false}};
        else selected={skill:'evade',args:{from:{...threat.position},entityId:String(threat.id),seekCover:true,digEscape:true}};
      }
      if(threat?.name==='enderman'&&observation.dimension!=='minecraft:the_nether'&&(observation.inventory?.['minecraft:water_bucket']||0)>0&&clock()>=(waterAttempted.get(String(threat.id))||0))selected={skill:'waterGuard',args:{entityId:String(threat.id)}};
      return selected?{ ...response, priority: urgentEscape?1000:990, action:selected }:{...response,action:null};
    },
    recordResult(result,action=selected){
      if(action?.skill==='evade'&&result.outcome==='success'&&action.args?.entityId!=null){
        const id=String(action.args.entityId),dimension=latest?.dimension,at=clock();
        const repeat=pursuit?.id===id&&pursuit.dimension===dimension&&at>=pursuit.at&&at-pursuit.at<=6000;
        pursuit={id,dimension,at,count:repeat?Math.min(2,pursuit.count+1):1};
      }
      if(result.outcome==='failure'&&String(action?.args?.entityId)===focus?.id)focus=null;
      if(action?.skill==='waterGuard'){waterAttempted.set(String(action.args.entityId),clock()+10000);return;}
      if(!action||!['combat','evade','shoot'].includes(action.skill)||result.outcome!=='failure')return;
      if(action.skill==='shoot'){
        rangedBlocked.set(String(action.args.entityId),{until:clock()+1500,dimension:latest?.dimension});
        while(rangedBlocked.size>64)rangedBlocked.delete(rangedBlocked.keys().next().value);
        return;
      }
      if(action.skill==='evade'){
        if(/No route|No known safe route found|Start position changed|route|path/i.test(result.detail||''))retreatBlocked.set(String(action.args.entityId),{until:clock()+1500,dimension:latest?.dimension,self:latest?.self?.position?{...latest.self.position}:null});
        return;
      }
      const entity=latest?.entities?.find(e=>String(e.id)===String(action.args.entityId));
      failed.set(String(action.args.entityId),{at:clock(),until:clock()+5000,transientAim:/aim|turn|target moved/i.test(result.detail||''),dimension:latest?.dimension,self:latest?.self?.position?{...latest.self.position}:null,target:entity?.position?{...entity.position}:null});
      while(failed.size>64)failed.delete(failed.keys().next().value);
    },
    snapshot:()=>({focus:focus?{...focus,until:focusUntil}:null,mode:selected?.skill||'idle',failedTargets:failed.size,blockedShots:rangedBlocked.size,blockedRetreats:retreatBlocked.size}),
    attach(core){
      reactor.managesRetries=true;
      let current=null;
      const start=d=>{current=d.id===reactor.id?d.action:null;};
      const finish=e=>{if(e.rule===reactor.id&&current)reactor.recordResult(e,current);current=null;};
      core.on('action:start',start);core.on('action:finish',finish);
      return ()=>{core.off('action:start',start);core.off('action:finish',finish);};
    }
  };return reactor;
}
