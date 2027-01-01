import {dragonDecision,dragonBowReady,pillarExit,canFinishMelee,canApproachMelee} from './endgame.js';
import {planEndLanding} from './end-landing.js';
import {planRouteToAny} from '../packages/omconnect/src/navigation.js';
import {editDecision} from '../packages/omconnect/src/protection.js';
import {planPearlEscape} from '../packages/omconnect/src/fall-safety.js';
import {isAir,isFullBlock,planRoute} from './navigation.js';
import {bridgeMaterials,solveAim,perchedDragonHead} from '../omconnect/index.js';
import {swordContact,preferredDragonAxe,hasPreparedAxe} from '../packages/omconnect/src/dragon-melee.js';
import {remainingDurability} from '../packages/omconnect/src/equipment.js';

import {createArrowRecovery} from './arrow-recovery.js';
import {createPerchPosition,breathRoute} from './perch-position.js';
import {planTerrainAdvance} from './terrain-advance.js';
const floor=p=>({x:Math.floor(p.x),y:Math.floor(p.y),z:Math.floor(p.z)});
const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
const act=(skill,args,reason,priority=100)=>({action:{skill,args},reason,priority});
const idle=reason=>({action:null,reason});

/** Native End policy: observed trajectories, reversible towers and cage openings. */
export function createDragonPolicy({client,maxTowerHeight=48,preferRange=false}={}) {
  if(!client?.world||!Number.isInteger(maxTowerHeight)||maxTowerHeight<1||maxTowerHeight>64)throw new Error("Dragon policy: client and maxTowerHeight 1–64.");
  let tower=null,failures=0,lastReason="Wait End.",pearlUntil=0;
  const openedCrystals=new Set(),pendingShots=new Map(),shotTicks=new Map();
  const recovery=createArrowRecovery({client});
  const rejectedBases=new Map();
  const baseKey=p=>[p.x,p.y,p.z].join('/');
  const rejected=p=>(rejectedBases.get(baseKey(p))??0)>Date.now();
  const block=p=>client.world.blockAt(p);
  const perch=createPerchPosition({getBlock:block,client});
  let snow=false,roarAt=null;
  const shootArgs=(e,useSnow=snow)=>useSnow&&e.name==='end_crystal'?{entityId:e.id,weapon:'snowball'}:{entityId:e.id};
  const shot=(e,from=client.state.position,useSnow=snow)=>solveAim({
    weapon:useSnow&&e.name==='end_crystal'?'snowball':'bow',origin:{...from,y:from.y+1.52},
    target:{...e.position,y:e.position.y+(e.name==='ender_dragon'?1.8:(client.registry.entitiesByName[e.name]?.height??2)/2)},
    maxTicks:e.name==='end_crystal'&&!useSnow?110:80,targetVelocity:e.velocity||{x:0,y:0,z:0},getBlock:block});
  const shootable=(e,from)=>shot(e,from).status==='aimed';
  const ownSupport=o=>client.pillarBlocks?.has(`${o.dimension}/${Math.floor(o.self.position.x)},${Math.round(o.self.position.y)-1},${Math.floor(o.self.position.z)}`);
  const cages=e=>{
    const p=floor(e.position),found=[];
    for(let x=-2;x<=2;x++)for(let z=-2;z<=2;z++)for(let y=0;y<=3;y++){
      const b={x:p.x+x,y:p.y+y,z:p.z+z};if(block(b)?.name==='iron_bars')found.push(b);
    }return found;
  };
  const sides=[[1,0],[-1,0],[0,1],[0,-1]];
  const cageFace=(e,[dx,dz])=>{
    const p=floor(e.position);
    return [1,0,2].map(k=>({x:p.x+dx*2,y:p.y+k,z:p.z+dz*2}));
  };
  const openedSides=e=>sides.filter(d=>cageFace(e,d).slice(0,2).every(q=>isAir(block(q))));
  // The upper bars are thin collision shapes. Trace both arcs through
  // those shapes, then let A* choose a reachable launch cell. A full
  // ceiling, an unknown chunk or an intervening pillar still blocks it.
  const roofLane=(e,o)=>{
    if(snow)return null;
    const p=floor(e.position),start=floor(o.self.position);
    const {occupied}=breathRoute(o);
    const goals=[];
    for(const n of [15,22,10,30,38,47,56])for(const [dx,dz] of [[1,1],[1,-1],[-1,1],[-1,-1]]){
      const x=p.x+n*dx,z=p.z+n*dz;
      if(Math.hypot(x-start.x,z-start.z)>95||x===start.x&&z===start.z)continue;
      for(let y=start.y+8;y>=start.y-9;y--){
        const q={x,y,z};
        if(!isFullBlock(block({x,y:y-1,z}))||!isAir(block(q))||!isAir(block({x,y:y+1,z})))continue;
        if(!rejected(q)&&!occupied(q)&&shootable(e,{x:x+.5,y,z:z+.5}))goals.push(q);
        break;
      }
    }
    if(!goals.length)return null;
    const path=planRouteToAny({start,goals,getBlock:block,occupied,maxNodes:5000,maxDistance:96,maxDrop:2});
    if(path.status!=='planned'||!path.steps.length)return null;
    return act('navigate',{...path.selectedGoal,range:0,bridge:false,excavate:false,sprintJump:false,maxDrop:2},
      'Reach a ground position with a clear arc between the observed bars.');
  };
  const firingLane=(e,here)=>{
    const goals=[],start=floor(here),p=floor(e.position);
    for(const [dx,dz] of openedSides(e)){
      for(const n of [32,38,26,44,22,50,18,56])for(const offset of [0,2,-2,4,-4,6,-6]){
        const x=p.x+n*dx-offset*dz,z=p.z+n*dz+offset*dx;
        for(let y=start.y+9;y>=start.y-10;y--){
          const q={x,y,z};
          if(!isFullBlock(block({x,y:y-1,z}))||!isAir(block(q))||!isAir(block({x,y:y+1,z})))continue;
          if(shootable(e,{x:x+.5,y,z:z+.5}))goals.push(q);
          break;
        }
        if(goals.length>=12)break;
      }
    }
    if(!goals.length)return null;
    const route=planRouteToAny({start,goals,getBlock:block,maxNodes:5000,maxDistance:96,maxDrop:2});
    if(route.status!=='planned'||!route.steps.length)return null;
    return act('navigate',{...route.selectedGoal,range:0,bridge:false,maxDrop:2,sprintJump:false},'Line up with the observed opening in the cage from the ground.');
  };
  const nearbyLadder=here=>{
    const foot=floor(here),found=[];
    for(let dx=-8;dx<=8;dx++)for(let dz=-8;dz<=8;dz++){
      const p={x:foot.x+dx,y:foot.y,z:foot.z+dz},b=block(p);
      if(b?.name!=='ladder')continue;
      const facing=b.getProperties?.().facing,dir={north:[0,-1],south:[0,1],east:[1,0],west:[-1,0]}[facing];if(!dir)continue;
      let top=p.y;while(top<p.y+16&&block({...p,y:top})?.name==='ladder')top++;
      const exit={x:p.x-dir[0],y:top,z:p.z-dir[1]};
      if(top<=p.y||!isFullBlock(block({...exit,y:top-1}))||!isAir(block(exit))||!isAir(block({...exit,y:top+1})))continue;
      found.push({p,d:Math.hypot(dx,dz)});
    }
    return found.sort((a,b)=>a.d-b.d)[0]?.p||null;
  };
  const perchedMelee=(dragon,o,urgent=false)=>{
    const here=o.self.position;
    const head=perchedDragonHead(dragon);if(!head)return idle("The position of the dragon's head is not yet known.");
    const eye={...here,y:here.y+1.62};
    if(swordContact(eye,head,block)){
      if(urgent&&hasPreparedAxe(client)){
        if(performance.now()<(client.nextAttackAt||0))return act('wait',{durationMs:80},'Wait for the prepared axe to recover.');
        return act('attackDragon',{entityId:dragon.id,critical:false,useHeldAxe:true},'Strike with the prepared axe during the brief contact.',800);
      }
      return act('attackDragon',{entityId:dragon.id,critical:!urgent},'Strike the visible head while the dragon is perched.',800);
    }
    const {occupied,waypoint}=breathRoute(o);
    const candidates=[];
    for(const [dx,dz] of [[2,0],[-2,0],[0,2],[0,-2],[2,2],[2,-2],[-2,2],[-2,-2],[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1],[0,0]])for(let y=Math.floor(head.y)-4;y<=Math.floor(head.y);y++){
      const q={x:Math.floor(head.x+dx),y,z:Math.floor(head.z+dz)},center={x:q.x+.5,y:y+1.62,z:q.z+.5};
      const support=block({...q,y:y-1});
      if(!isFullBlock(support)||support.name==='end_portal'||support.name==='end_gateway'||!isAir(block(q))||!isAir(block({...q,y:y+1})))continue;
      if(occupied(q)||!swordContact(center,head,block))continue;
      candidates.push(q);
    }
    const path=candidates.length&&planRouteToAny({start:floor(here),goals:candidates,getBlock:block,occupied,maxNodes:3500,maxDistance:48,maxDrop:2});
    const goal=path?.status==='planned'&&waypoint(path);
    return goal?act('navigate',{...goal,range:0,bridge:false,excavate:false,sprintJump:false,maxDrop:2},'Approach the perched head from a supported position.',600):idle('No safe approach to the perched head.');
  };
  const supports=reserve=>{
    const items=client.inventory.items(),materials=bridgeMaterials(client.registry,items,
      {blockAtState:id=>client.world.Block.fromStateId(id,0)});
    const budget=items.filter(i=>i.name.endsWith('_pickaxe')).reduce((n,i)=>n+Math.max(0,remainingDurability(i,client.registry)-1),0);
    const counts=new Map();
    for(const b of materials)counts.set(b.block,(counts.get(b.block)??0)+b.count);
    let best={available:0};
    for(const [block,n] of counts){
      const soft=/^minecraft:(?:dirt|coarse_dirt|grass_block|[a-z_]+_wool)$/.test(block);
      const available=soft?n:Math.min(n,budget-reserve);
      if(available>best.available)best={available,block};
    }
    return best;
  };
  const towerPlan=(e,o)=>{
    const {available,block:material}=supports(3),here=floor(o.self.position),goalY=Math.floor(e.position.y);
    if(!available)return null;
    const options=[];
    for(const [dx,dz] of [[5,0],[-5,0],[0,5],[0,-5]])for(let dy=6;dy>=-8;dy--){
      const anchor={x:Math.floor(e.position.x)+dx,y:here.y+dy,z:Math.floor(e.position.z)+dz},height=goalY-anchor.y;
      if(height<0||height>maxTowerHeight||height>available||rejected(anchor)||!isFullBlock(block({...anchor,y:anchor.y-1})))continue;
      if(!Array.from({length:height+4},(_,y)=>isAir(block({...anchor,y:anchor.y+y}))).every(Boolean))continue;
      const face=cageFace(e,[Math.sign(dx),Math.sign(dz)]);
      if(!face.some(p=>block(p)?.name==='iron_bars')||face.some(p=>block(p)?.name==='iron_bars'&&!editDecision(client,'dig',p).allowed))continue;
      const route=planRoute({start:here,goal:anchor,getBlock:block,maxNodes:4000,maxDistance:96,maxDrop:2});
      if(route.status==='planned')options.push({...anchor,height,cost:route.cost+height*3});
    }
    const anchor=options.sort((a,b)=>a.cost-b.cost)[0];
    return anchor?{entityId:e.id,anchor:{x:anchor.x,y:anchor.y,z:anchor.z},material,topY:goalY,mode:'approach',opened:0}:null;
  };
  const rangedTowerPlan=(e,o)=>{
    const {available,block:material}=supports(0);
    if(!available)return null;
    const here=floor(o.self.position),options=[];
    // A snowball can clear a lip well above the thrower. Test the lowest
    // useful shot first, staying out of the blast and away from the fountain.
    const offsets=snow?[24,21,18,15,12,8,4,1]:[1];
    const sites=[];
    if(Math.hypot(here.x+.5-e.position.x,here.z+.5-e.position.z)>=13)sites.push(here);
    for(const radius of snow?[14,18,23]:[18,24,30])for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,1],[1,-1],[-1,-1]]){
      sites.push({x:Math.floor(e.position.x+dx*radius),z:Math.floor(e.position.z+dz*radius)});
    }
    for(const {x,z} of sites){
      for(let y=here.y+6;y>=here.y-8;y--){
        const anchor={x,y,z};
        if(rejected(anchor)||!isFullBlock(block({...anchor,y:y-1}))||!isAir(block(anchor))||!isAir(block({...anchor,y:y+1})))continue;
        let previous=-1;
        for(const drop of offsets){
          const topY=Math.max(y,Math.floor(e.position.y)-drop),height=topY-y;
          if(height===previous)continue;
          previous=height;
          if(height>maxTowerHeight||height>available)break;
          if(!Array.from({length:height+3},(_,step)=>isAir(block({...anchor,y:y+step}))).every(Boolean))break;
          const top={x:x+.5,y:topY,z:z+.5};
          if(dist(top,e.position)<12||!shootable(e,top))continue;
          const route=planRoute({start:here,goal:anchor,getBlock:block,maxNodes:3000,maxDistance:96,maxDrop:2});
          const exposed=height>5?Math.max(0,43-Math.hypot(top.x,top.z)):0;
          if(route.status==='planned')options.push({anchor,topY,cost:route.cost+height*6+exposed});
          break;
        }
        break;
      }
    }
    const best=options.sort((a,b)=>a.cost-b.cost)[0];
    return best?{entityId:e.id,anchor:best.anchor,material,topY:best.topY,mode:'approach',kind:'ranged',shots:0,opened:0}:null;
  };
  const react=o=>{
    if(o.dimension!=='minecraft:the_end')return idle("Dragon fight is available in End.");
    recovery.observe();
    const ranged=dragonBowReady(o,client);
    const canFinish=canApproachMelee(o,client);
    snow=!!o.inventory?.['minecraft:snowball']&&!ranged;
    const decision=dragonDecision(o,client),here=o.self.position;
    roarAt=o.entities.some(e=>e.name==='ender_dragon'&&e.phase===7)?(roarAt??Date.now()):null;
    if(decision.mode==='completed')return null;
    if(Date.now()<pearlUntil)return act('wait',{durationMs:200},'Wait for the server to confirm the pearl landing.',850);
    if(o.self.onGround===false&&tower)return idle('Wait for the next confirmed pillar landing.');
    if(decision.mode==='evade'&&decision.target&&ownSupport(o)&&pillarExit(client,here)){
      tower=null;
      return act('evade',{from:decision.target,digEscape:false},'Leave the short pillar on a supported escape route.',1000);
    }
    // Finish dismantling the known tower before walking away or evading on its top.
    if(tower && (tower.mode==='descend' || failures>=2 || !o.entities.some(e=>e.id===tower.entityId))){
      if(ownSupport(o))return act('descendPillar',{count:1},'Return on the confirmed support after opening the cage.',850);
      tower=null;failures=0;
    }
    if(!tower&&ownSupport(o))return act('descendPillar',{count:1},'Resume the interrupted descent on a confirmed support.',850);
    if(!tower&&o.self.health>10&&o.inventory?.['minecraft:ender_pearl']&&client.state?.onGround){
      const feet=floor(here);
      const isolated=['cobblestone','cobbled_deepslate','dirt'].includes(block({...feet,y:feet.y-1})?.name)&&
        sides.every(([dx,dz])=>[1,2,3,4].every(depth=>isAir(block({x:feet.x+dx,y:feet.y-depth,z:feet.z+dz}))));
      if(isolated&&planPearlEscape(client.state,block,{endermen:[...client.entities.values()]})){
        return act('escapePearl',{},'Use a verified landing to leave an isolated column of uncertain ownership.',850);
      }
    }
    const cloud=o.entities.find(e=>e.name==='area_effect_cloud'&&Math.abs(e.position.y-here.y)<3&&
      Math.hypot(e.position.x-here.x,e.position.z-here.z)<(e.radius||3)+2);
    if(cloud)return ownSupport(o)?act('descendPillar',{count:1},"Walk from your own support below the cloud.",1000):act('evade',{from:cloud.position},"Out of the air cloud.",1000);
    if(o.self.health<10&&!canFinish&&!ranged&&canFinishMelee(o,true)&&
       o.entities.some(e=>e.name==='ender_dragon'&&[0,2,3].includes(e.phase)&&e.position&&dist(here,e.position)>16)){
      const axe=preferredDragonAxe(client);
      if(axe&&o.inventory['minecraft:'+axe]&&client.inventory.held()?.name!==axe)
        return act('select',{item:'minecraft:'+axe},'Prepare for a counter without approaching the dragon.');
    }
    // Without food we cannot regenerate. Only approach the outer ring
    // during distant flight or after locating the projected breath.
    if(o.self.health<6&&!tower&&!ranged&&canFinishMelee(o,true)&&hasPreparedAxe(client)){
      const d=o.entities.find(e=>e.name==='ender_dragon'&&e.health<=18&&e.position);
      const head=d?.phase===5&&perchedDragonHead(d);
      if(head||d&&[0,2].includes(d.phase)&&dist(here,d.position)>16){
        const spot=head?{x:head.x+(head.x-d.position.x)*.38,z:head.z+(head.z-d.position.z)*.38}:null;
        const outer=perch.stage(o,spot,true);
        if(outer)return outer;
      }
    }
    if(o.self.health<=8&&!canFinish)return idle("We need to restore health before the fight continues.");
    if(tower){
      const e=o.entities.find(e=>e.id===tower.entityId);
      // The movement executor completes a route on entering its target
      // cell. The pillar executor performs its own fine alignment there.
      if(Math.floor(here.x)!==tower.anchor.x||Math.floor(here.z)!==tower.anchor.z||here.y<tower.anchor.y-.1)
        return act('navigate',{...tower.anchor,range:0,bridge:false,sprintJump:false},'Reach the verified base of the pillar.');
      if(here.y<tower.topY-.1){
        const dragon=o.entities.find(e=>e.name==='ender_dragon'&&e.position);
        if(dragon&&dist(dragon.position,here)<19){
          if(ownSupport(o)){tower.mode='descend';return act('descendPillar',{count:1},'Lower exposure while the dragon passes the tower.',850);}
          return act('wait',{durationMs:320},'Wait for the dragon to pass before climbing.',850);
        }
        tower.mode='climb';return act('pillar',{count:1,block:tower.material},'Climb one confirmed block to the firing position.',850);
      }
      if(tower.kind==='ranged'){
        if(tower.mode==='waiting'&&Date.now()<(pendingShots.get(e.id)||0))return act('wait',{durationMs:250},"Wait for the crystal to hit the long pole.");
        if(tower.shots<3&&shootable(e,here)){
          const aim=shot(e,here);shotTicks.set(e.id,aim.ticks);
          return act('shoot',shootArgs(e),"Shoot open crystal from a safe distance.");
        }
        tower.mode='descend';return ownSupport(o)?act('descendPillar',{count:1},"Return from the firing position after the verified shots."):idle("No own launch support found.");
      }
      const center=floor(e.position),face=cageFace(e,[Math.sign(tower.anchor.x-center.x),Math.sign(tower.anchor.z-center.z)]);
      const eye={...here,y:here.y+1.62},bars=face.filter(p=>block(p)?.name==='iron_bars'&&dist(eye,{x:p.x+.5,y:p.y+.5,z:p.z+.5})<4.2&&editDecision(client,'dig',p).allowed);
      // Remove an accessible near wall, never the crystal's supporting bedrock.
      if(bars.length && tower.opened<3)return act('dig',{...bars[0],block:'minecraft:iron_bars',dropRequired:false},'Open a vertical firing lane without striking the crystal.',850);
      if(openedSides(e).length)openedCrystals.add(e.id);
      tower.mode='descend';return ownSupport(o)?act('descendPillar',{count:1},'Descend before shooting the exposed crystal.',850):idle('Wait for a confirmed support below the cage.');
    }
    if(decision.mode==='evade' && decision.target)return act('evade',{from:decision.target},decision.reason,950);
    if(!ownSupport(o)){
      const landing=planEndLanding(client,o);
      if(landing)return landing;
    }
    if(decision.mode==='perch'){
      // Only the safety reactor can interrupt a shallow knockback to
      // strike. Do not plan an approach while the landing is uncertain.
      if(o.self.onGround===false)return idle('Wait for the landing or a verified immediate strike.');
      const dragon=o.entities.find(e=>e.id===decision.entityId);
      if(dragon){
        // Breath pools persist between perches. Never return to the same
        // sword position just because the exit path cleared the cloud.
        const head=perchedDragonHead(dragon);
        if(head&&dragon.phase===5&&(o.self.health>=16||canFinish)&&!ranged){
          // The dragon remains facing the old cloud while breathing. Wait
          // beside the fountain on its clear flank for the next head turn.
          const spot={x:head.x+(head.x-dragon.position.x)*.38,z:head.z+(head.z-dragon.position.z)*.38};
          if(Math.hypot(spot.x-here.x,spot.z-here.z)>7.5){
            // A fall rescue or a meal can leave the bucket or food in
            // hand. Restore the weapon before the head starts turning.
            if(o.self.onGround&&(o.self.food>14||canFinish)&&o.inventory?.['minecraft:iron_sword']){
              const axe=preferredDragonAxe(client);
              if(axe&&o.inventory?.['minecraft:'+axe]&&client.inventory.held()?.name!==axe)
                return act('select',{item:'minecraft:'+axe},'Prepare the axe on the clear side of the breath cloud.');
            }
            const stage=perch.stage(o,spot);
            if(stage)return stage;
            if(Math.hypot(here.x,here.z)<6)return act('wait',{durationMs:220},'Hold a safe flank outside the breath cloud.');
          }
        }
        const closeRoar=dragon.phase===7&&Date.now()-roarAt<950&&head&&dist({...here,y:here.y+1.62},head)<4&&
          !ranged&&['iron_sword','diamond_sword','netherite_sword'].some(n=>o.inventory?.['minecraft:'+n]);
        const danger=dragon.phase!==6&&!closeRoar||o.self.health<16&&!canFinish||preferRange&&ranged||o.entities.some(e=>
          e.name==='area_effect_cloud'&&head&&dist(e.position,head)<(e.radius||3)+3);
        if(danger){
          if(dist(here,dragon.position)<13)return act('evade',{from:{...dragon.position},digEscape:false},'Leave the breath attack area before the next volley.',950);
          return act('wait',{durationMs:350},'Hold a safe distance until the dragon leaves its breath attack.');
        }
      }
      return dragon?perchedMelee(dragon,o,!ranged):idle("The dragon sitting is no longer visible.");
    }
    const sparse=(o.inventory?.['minecraft:arrow']??0)<3;
    if(sparse||decision.mode==='dragon'&&dist(here,o.entities.find(e=>e.name==='ender_dragon').position)>40){
      const recover=recovery.recover(o);
      if(recover)return recover;
    }
    if(!(snow&&decision.mode==='crystal')&&!ranged){
      if(decision.mode==='dragon'){
        const dragon=o.entities.find(e=>e.id===decision.entityId);
        if(dragon?.phase!==9){
          // A slot switch starts a fresh attack cooldown. Draw the blade
          // between perches, before the head crosses the striking arc.
          const held=client.inventory?.held?.();
          if(o.self.onGround&&(o.self.health>=15||canFinish)&&[0,2,3].includes(dragon?.phase)&&dist(here,dragon.position)>16){
            const sword=['netherite_sword','diamond_sword','iron_sword'].find(n=>o.inventory?.['minecraft:'+n]&&
              client.inventory?.items?.().some(i=>i.name===n&&remainingDurability(i,client.registry)>0));
            const axe=sword==='iron_sword'&&preferredDragonAxe(client);
            const weapon=axe&&o.inventory?.['minecraft:'+axe]?axe:sword;
            if(weapon&&held?.name!==weapon)return act('select',{item:'minecraft:'+weapon},'Ready the melee weapon while the dragon circles.');
          }
          const stage=perch.stage(o);
          if(stage)return stage;
        }
        return act('wait',{durationMs:350},'Wait for the next safe melee opening or a recoverable arrow.');
      }
      return idle(decision.mode==='search'?'No dragon is observed in range. Wait for a fresh sighting.':
        'No ammunition for the remaining crystals.');
    }
    const clearCrystals=o.entities.filter(e=>e.name==='end_crystal'&&dist(e.position,here)>=12&&Date.now()>=(pendingShots.get(e.id)||0))
      .map(e=>{
        if(ranged&&o.inventory?.['minecraft:snowball']&&dist(e.position,here)<=32){
          const aim=shot(e,here,true);
          if(aim.status==='aimed')return {e,aim,useSnow:true};
        }
        return {e,aim:shot(e),useSnow:snow};
      }).filter(s=>s.aim.status==='aimed').sort((a,b)=>Number(b.useSnow)-Number(a.useSnow)||a.aim.ticks-b.aim.ticks);
    if(clearCrystals.length){
      const chosen=clearCrystals[0];shotTicks.set(chosen.e.id,chosen.aim.ticks);
      return act('shoot',shootArgs(chosen.e,chosen.useSnow),"Shoot a crystal with a proven trajectory.");
    }
    if(o.entities.some(e=>e.name==='end_crystal'&&Date.now()<(pendingShots.get(e.id)||0)))return act('wait',{durationMs:250},"Wait for the arrow to come out.");
    // A nearby cage must not block a safe ground approach to another crystal.
    const rankedCrystals=o.entities.filter(e=>e.name==='end_crystal')
      .map(e=>({e,caged:cages(e).length>0,distance:dist(e.position,here)}))
      .sort((a,b)=>Number(a.caged)-Number(b.caged)||a.distance-b.distance);
    const e=rankedCrystals[0]?.e??o.entities.find(e=>e.id===decision.entityId);
    if(!e)return idle("Target not observed; The absence of a dragon does not prove victory.");
    if(!snow&&(!o.inventory['minecraft:bow']||!o.inventory['minecraft:arrow']))return idle("You need bow and arrows to fight.");
    if(e.name==='ender_dragon'){
      if(e.phase===9)return act('wait',{durationMs:500},'Wait for server confirmation of the dragon death.');
      if(dist(here,e.position)>48&&dist(here,e.position)<82)
        return act('wait',{durationMs:300},'Conserve arrows until the circling dragon returns to range.');
    }
    if(shootable(e))return act('shoot',shootArgs(e),decision.reason);
    const ladder=nearbyLadder(here);
    if(ladder)return act('climbLadder',ladder,"Go up the observed ladder to the island and open the review.");
    if(e.name==='end_crystal'&&!rankedCrystals[0]?.caged){
      // Prefer ground-level sightlines. Search at different heights on slopes
      // before considering a tall, exposed shooting platform.
      const start=floor(here);
      for(const radius of [5,10,16])for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1],[.7,.7],[-.7,.7],[.7,-.7],[-.7,-.7]]){
        const x=start.x+Math.round(dx*radius),z=start.z+Math.round(dz*radius);
        for(let y=start.y+4;y>=start.y-4;y--){
          const q={x,y,z},center={x:x+.5,y,z:z+.5};
          if(!isFullBlock(block({x,y:y-1,z}))||!isAir(block(q))||!isAir(block({x,y:y+1,z})))continue;
          if(dist(center,e.position)<12||!shootable(e,center))continue;
          const route=planRoute({start,goal:q,getBlock:block,maxNodes:1200,maxDistance:24,maxDrop:2});
          if(route.status==='planned')return act('navigate',{...q,range:0,maxDrop:2,bridge:false,sprintJump:false},'Move to a verified ground firing position.');
        }
      }
    }
    if(e.name==='end_crystal'&&!rankedCrystals[0]?.caged&&dist(here,e.position)<45){
      tower=rangedTowerPlan(e,o);
      if(tower){
        if(baseKey(tower.anchor)===baseKey(floor(here)))return act('wait',{durationMs:75},'Check the footing before a short climb.');
        return act('navigate',{...tower.anchor,range:0,bridge:false,sprintJump:false},'Move to the base of a short firing platform.');
      }
    }
    if(e.name==='end_crystal' && cages(e).length){
      const lane=firingLane(e,here)||roofLane(e,o);
      if(lane)return lane;
      if(o.self.health<15)return idle('Heal before climbing beside the cage.');
      tower=towerPlan(e,o);
      if(tower)return act('navigate',{...tower.anchor,range:0,bridge:false,sprintJump:false},"Prepare a reversible rise to closed crystal.");
    }
    // Try another ground firing position before spending blocks on a tower.
    const p=floor(here);
    for(const [dx,dz] of [[6,0],[-6,0],[0,6],[0,-6],[4,4],[-4,-4]]){
      const q={x:p.x+dx,y:p.y,z:p.z+dz},center={x:q.x+.5,y:q.y,z:q.z+.5};
      if(e.name==='end_crystal'&&dist(center,e.position)<12||!shootable(e,center))continue;
      if(planRoute({start:p,goal:q,getBlock:block,maxNodes:1500,maxDistance:16,maxDrop:1}).status==='planned')return act('navigate',{...q,range:0,bridge:false,sprintJump:false},"Change Position for Free Trace.");
    }
    // When the target is hidden beyond a rising slope, move toward it in
    // checked terrain stages. Each destination has confirmed support and A*.
    const vx=e.position.x-here.x,vz=e.position.z-here.z,len=Math.hypot(vx,vz)||1;
    for(const step of [16,12,8,4])for(const lateral of [0,2,-2,4,-4]){
      const x=Math.floor(here.x+vx/len*step-vz/len*lateral),z=Math.floor(here.z+vz/len*step+vx/len*lateral);
      for(let y=p.y+6;y>=p.y-3;y--){
        const q={x,y,z};if(!isAir(block(q))||!isAir(block({...q,y:y+1}))||!isFullBlock(block({...q,y:y-1})))continue;
        if(e.name==='end_crystal'&&dist({x:x+.5,y:y+1.62,z:z+.5},e.position)<12)continue;
        const route=planRoute({start:p,goal:q,getBlock:block,maxNodes:2500,maxDistance:24,maxDrop:2});
        if(route.status==='planned')return act('navigate',{...q,range:0,bridge:false,sprintJump:true},"Approaching the observed slope to the firing position.");
      }
    }
    if(e.name==='end_crystal'&&isFullBlock(block({...p,y:p.y-1}))){
      const crystals=o.entities.filter(c=>c.name==='end_crystal');
      const centroid=k=>Math.round(crystals.reduce((n,c)=>n+c.position[k],0)/crystals.length);
      const goal={x:centroid('x'),z:centroid('z'),y:Math.min(p.y+5,65)};
      const action=planTerrainAdvance({start:p,goal,getBlock:block,vertical:true,
        canDig:(b,q)=>b.name==='end_stone'&&editDecision(client,'dig',q).allowed,
        occupied:q=>crystals.some(c=>dist(c.position,q)<12)});
      if(action)return {action,priority:100,reason:'Leave the blocked firing position on supported ground.'};
    }
    return idle("No verified position for firing or lifting; Need a new field of observation.");
  };
  return {react(o){const result=react(o);lastReason=result?.reason||"The dragon's death confirmed.";return result;},recordResult(e,action){
    perch.recordResult(e,action);
    if(e.outcome==='failure'){
      failures++;
      if(action.skill==='shoot')pendingShots.delete(action.args.entityId);
      if(tower&&failures>=2&&['navigate','pillar'].includes(action.skill)){
        if(rejectedBases.size>=48)rejectedBases.delete(rejectedBases.keys().next().value);
        rejectedBases.set(baseKey(tower.anchor),Date.now()+45000);
      }
    }
    else if(e.outcome==='success'){
      failures=0;
      if(action.skill==='escapePearl')pearlUntil=Date.now()+1700;
      if(tower&&action.skill==='dig'&&action.args.block==='minecraft:iron_bars')tower.opened++;
      if(tower?.kind==='ranged'&&action.skill==='shoot'&&String(action.args.entityId)===String(tower.entityId)){tower.shots++;tower.mode='waiting';}
      if(action.skill==='shoot')pendingShots.set(action.args.entityId,Date.now()+Math.max(1000,(shotTicks.get(action.args.entityId)||20)*50+800));
    }
  },snapshot:()=>({tower:tower?structuredClone(tower):null,failures,reason:lastReason,openedCrystals:[...openedCrystals],pendingShots:[...pendingShots]})};
}
