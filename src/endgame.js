import { blockKey, planConstruction } from './construction.js';
import {perchedDragonHead,swordContact,shallowKnockback,hasPreparedAxe} from '../packages/omconnect/src/dragon-melee.js';
import {remainingDurability} from '../packages/omconnect/src/equipment.js';
import {incomingDragonFireball} from '../packages/omconnect/src/dragon-evasion.js';
import {hasRecoveryFood} from './needs.js';
import {isAir,isFullBlock,isHazard} from './navigation.js';
const air = n => ['minecraft:air', 'minecraft:cave_air', 'minecraft:void_air'].includes(n);
const point = p => p && ['x', 'y', 'z'].every(k => Number.isFinite(p[k]) && Math.abs(p[k]) <= 30000000);
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** Four by five frame. Corners provide placement supports for the upper row. */
export function createNetherPortalBlueprint({ origin, axis = 'x', compact = false }) {
  if(typeof compact!=='boolean')throw new TypeError('compact must be boolean.');
  if (!point(origin) || !Object.values(origin).every(Number.isInteger) || !['x', 'z'].includes(axis)) throw new Error("Portal: whole origin.x/y/z and axis x or z.");
  const cells = [], interior = [];
  for (let y = 0; y < 5; y++) for (let u = 0; u < 4; u++) {
    const p = { x: origin.x + (axis === 'x' ? u : 0), y: origin.y + y, z: origin.z + (axis === 'z' ? u : 0) };
    if (y === 0 || y === 4 || u === 0 || u === 3) {
      const corner=(y===0||y===4)&&(u===0||u===3);
      cells.push({...p,block:compact&&corner?'minecraft:cobblestone':'minecraft:obsidian'});
    } else interior.push(p);
  }
  return { schemaVersion: 1, id: 'nether-portal', origin: { ...origin }, axis, ...(compact?{compact}:{}), cells, air: interior };
}
export function planNetherPortal({ blueprint, blocks, inventory = {} }) {
  const expected = createNetherPortalBlueprint({ origin: blueprint.origin, axis: blueprint.axis, compact: blueprint.compact });
  const frameReady = expected.cells.every(p => blocks[blockKey(p)] === p.block);
  if (frameReady && expected.air.every(p => blocks[blockKey(p)] === 'minecraft:nether_portal')) return { status: 'completed', actions: [], entrance: expected.air[0] };
  const plan = planConstruction(expected, { blocks, inventory });
  if (plan.status !== 'completed') return plan;
  if (!(inventory['minecraft:flint_and_steel'] > 0)) return { status: 'needs-materials', shortages: { 'minecraft:flint_and_steel': 1 }, actions: [] };
  return { status: 'ready', actions: [{ skill: 'ignitePortal', args: { origin: expected.origin, axis: expected.axis, ...(expected.compact?{compact:true}:{}) } }] };
}

/** Recover a complete observed frame from one remembered interior cell, without hidden coordinates. */
export function observedNetherPortalFrame({interior,getBlock}){
  if(!point(interior)||!Object.values(interior).every(Number.isInteger)||typeof getBlock!=='function')throw new Error("Portal frame: interior and getBlock.");
  const name=p=>{const b=getBlock(p);return b?.name?.replace(/^minecraft:/,'')||b?.id?.replace(/^minecraft:/,'')||null;};
  for(const axis of ['x','z'])for(const u of [1,2])for(const y of [1,2,3])for(const compact of [false,true]){
    const origin={x:interior.x-(axis==='x'?u:0),y:interior.y-y,z:interior.z-(axis==='z'?u:0)},b=createNetherPortalBlueprint({origin,axis,compact});
    if(b.cells.every(p=>name(p)===p.block.slice(10))&&b.air.every(p=>['air','cave_air','void_air','nether_portal'].includes(name(p))))return b;
  }
  return null;
}

/** Estimate an area from observed eye flights; no seed or hidden world information. */
export function triangulateEyes(observations, { minBaseline = 16, maxResidual = 12 } = {}) {
  if (!Array.isArray(observations) || observations.length > 32 || !Number.isFinite(minBaseline) || minBaseline < 1 || !Number.isFinite(maxResidual) || maxResidual <= 0) throw new Error("Misobserved or triangulation tolerance.");
  if (observations.length < 2) return { status: 'insufficient', reason: "I need two shots from different points." };
  const rays = observations.map(o => {
    if (o.dimension !== 'minecraft:overworld' || !point(o.origin) || !point(o.end)) throw new Error("Requires origin/end of the observed flight of the eye overworld.");
    const dx = o.end.x - o.origin.x, dz = o.end.z - o.origin.z, length = Math.hypot(dx, dz);
    if (length < 2) return null;
    return { p: o.origin, dx: dx / length, dz: dz / length };
  });
  if (rays.some(r => !r)) return { status: 'insufficient', reason: "Too short a horizontal flight; Possible proximity to the fortress." };
  let baseline = 0;
  for (const a of rays) for (const b of rays) baseline = Math.max(baseline, Math.hypot(a.p.x - b.p.x, a.p.z - b.p.z));
  if (baseline < minBaseline) return { status: 'insufficient', reason: "Scratch the point of the throws further from each other." };
  let aa = 0, ab = 0, bb = 0, ax = 0, bx = 0;
  for (const r of rays) {
    const nx = -r.dz, nz = r.dx, d = nx * r.p.x + nz * r.p.z;
    aa += nx * nx; ab += nx * nz; bb += nz * nz; ax += nx * d; bx += nz * d;
  }
  const determinant = aa * bb - ab * ab;
  if (determinant / (rays.length ** 2) < 0.0001) return { status: 'insufficient', reason: "Directions are almost parallel: You need to move the drop point side-by-side." };
  const x = (ax * bb - bx * ab) / determinant, z = (bx * aa - ax * ab) / determinant;
  const residual = Math.sqrt(rays.reduce((s, r) => s + (-r.dz * (x - r.p.x) + r.dx * (z - r.p.z)) ** 2, 0) / rays.length);
  if (Math.abs(x) > 30000000 || Math.abs(z) > 30000000 || residual > maxResidual || rays.some(r => (x - r.p.x) * r.dx + (z - r.p.z) * r.dz < -2)) return { status: 'inconsistent', reason: "Flights are not consistent with the overall objective.", residual };
  return { status: 'estimated', position: { x, z }, residual, baseline, rays: rays.length };
}

export function fortressEvidence(observation) {
  const blocks = (observation.world?.sampledBlocks || []).filter(b => ['minecraft:nether_bricks', 'minecraft:nether_brick_fence', 'minecraft:nether_brick_stairs'].includes(b.name));
  const blazes = (observation.entities || []).filter(e => e.name === 'blaze');
  return { candidate: observation.dimension === 'minecraft:the_nether' && (blocks.length > 0 || blazes.length > 0), blocks, blazes };
}

/** Bow trajectory model in air; execution must still verify a visible, unobstructed path. */
export function aimBow({ origin, target, speed = 3, gravity = 0.05, drag = 0.99, maxTicks = 100 }) {
  if (!point(origin) || !point(target) || ![speed, gravity, drag].every(Number.isFinite) || speed <= 0 || speed > 5 || gravity < 0 || gravity > 1 || drag <= 0 || drag > 1 || !Number.isInteger(maxTicks) || maxTicks < 1 || maxTicks > 200) throw new Error("Invalid trajectory parameters.");
  const dx = target.x - origin.x, dz = target.z - origin.z, horizontal = Math.hypot(dx, dz), dy = target.y - origin.y;
  if (horizontal < 0.1) return { status: 'blocked', reason: "Target almost vertical over the arrow." };
  let best = null;
  for (let degrees = -70; degrees <= 85; degrees += 0.25) {
    const pitch = degrees * Math.PI / 180; let x = 0, y = 0, vx = speed * Math.cos(pitch), vy = speed * Math.sin(pitch), path = [{ ...origin }];
    for (let tick = 1; tick <= maxTicks; tick++) {
      const oldX = x, oldY = y; x += vx; y += vy;
      const ratio = x >= horizontal ? (horizontal - oldX) / (x - oldX) : 1;
      const px = oldX + (x - oldX) * ratio, py = oldY + (y - oldY) * ratio;
      path.push({ x: origin.x + dx * px / horizontal, y: origin.y + py, z: origin.z + dz * px / horizontal });
      if (x >= horizontal) { const error = Math.abs(py - dy); if (!best || error < best.error) best = { status: 'aimed', yaw: Math.atan2(-dx, -dz), pitch, ticks: tick - 1 + ratio, error, path }; break; }
      vx *= drag; vy = vy * drag - gravity;
    }
  }
  return best && best.error < 0.5 ? best : { status: 'blocked', reason: "No exact trajectory in the model budget." };
}

export function dragonDecision(o,client) {
  if (o.dimension !== 'minecraft:the_end') return { mode: 'blocked', reason: "We need to get in End." };
  if (o.endgame?.dragonDeath?.confirmed) return { mode: 'completed', reason: "The dragon's death occurred." };
  const self = o.self, entities = o.entities || [];
  if (!self?.position || self.health == null) return { mode: 'blocked', reason: "No agent status." };
  const cloud = entities.find(e => e.name === 'area_effect_cloud' &&
    Math.abs(e.position.y-self.position.y)<3&&
    Math.hypot(e.position.x-self.position.x,e.position.z-self.position.z)<(e.radius||3)+2);
  if (cloud || self.health <= 8&&!canApproachMelee(o,client)) return { mode: 'evade', target: cloud?.position, reason: cloud ? "Out of the Cloud of Damage." : "We need to restore health." };
  const crystals = entities.filter(e => e.name === 'end_crystal').sort((a, b) => dist(a.position, self.position) - dist(b.position, self.position));
  if (crystals.length) {
    const target = crystals[0];
    if (dist(target.position, self.position) < 12) return { mode: 'evade', target: target.position, reason: "Increase distance to blast crystal." };
    return { mode: 'crystal', entityId: target.id, reason: "First destroy the observed crystal." };
  }
  const dragon = entities.find(e => e.name === 'ender_dragon');
  if (!dragon) return { mode: 'search', reason: "Dragon isn't observed; Lack of substance doesn't prove victory." };
  // Sitting phases 5/6/7 reject arrows in Java. Do not shoot into an invulnerable perch.
  if ([5, 6, 7].includes(dragon.phase)) return { mode: 'perch', entityId: dragon.id, reason: "Wait for safe opportunity to hit the head of a sitting dragon." };
  return { mode: 'dragon', entityId: dragon.id, reason: "Shots fired at a observed dragon in flight." };
}

export function dragonBowReady(o,client){
  if(!o.inventory?.['minecraft:bow']||!o.inventory?.['minecraft:arrow'])return false;
  const bows=client.inventory?.items?.().filter(i=>i.name==='bow')??[];
  return !bows.length||!client.registry?.items||bows.some(i=>remainingDurability(i,client.registry)>0);
}

// Holding out for passive regeneration below 18 hunger can deadlock
// melee. Relax the health margin only when no recovery option remains.
export function canFinishMelee(o,contactAxe=false){
  const s=o.self,inv=o.inventory;
  if(o.dimension!=='minecraft:the_end'||!s?.onGround||!(s.health>0&&(contactAxe||s.health>=6)&&s.health<16&&s.food>=0&&s.food<18)||
     !inv?.['minecraft:water_bucket']||inv['minecraft:arrow']&&inv['minecraft:bow']||hasRecoveryFood(inv)||
     !['iron','diamond','netherite'].some(material=>inv['minecraft:'+material+'_sword']>0))return false;
  const dragon=o.entities?.find(e=>e.name==='ender_dragon');
  // Below five hearts, commit only within three ordinary head strikes
  // with the available weapon. Never chase below three hearts.
  const limit=s.health<10?(contactAxe?27:18):50;
  if(!(dragon?.health>0&&dragon.health<=limit)||o.entities.some(e=>e.name==='end_crystal'||e.provoked))return false;
  return [['head','helmet'],['chest','chestplate'],['legs','leggings'],['feet','boots']].every(([slot,part])=>
    ['iron','diamond','netherite'].some(material=>o.equipment?.[slot]?.name===material+'_'+part));
}

export function canApproachMelee(o,client){
  return canFinishMelee(o)||Boolean(client&&o.self?.health>=6&&o.self.health<10&&
    hasPreparedAxe(client)&&canFinishMelee(o,true));
}

// A short support has a faster exit than mining beneath the player.
// The evade executor checks the entire route against live observations.
export function pillarExit(client,position){
  const y=Math.round(position.y);
  for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){
    const read=h=>client.world.blockAt({x:Math.floor(position.x)+dx,y:y+h,z:Math.floor(position.z)+dz});
    if(!isAir(read(1))||!isAir(read(0)))continue;
    for(let d=1;d<=3;d++){
      const b=read(-d);
      if(isFullBlock(b)&&!isHazard(b))return true;
      if(!isAir(b))break;
    }
  }
  return false;
}
export function createEndSafetyReactor({client,clock=Date.now}={}) {
  let roarAt=null;
  return { id: 'overmind:end-safety', apiVersion: 1, preempt: true, react(o) {
    if(o.dimension==='minecraft:the_end'&&o.self?.position&&client){
      const p=o.self.position;
      const onPillar=client.pillarBlocks?.has(`${o.dimension}/${Math.floor(p.x)},${Math.round(p.y)-1},${Math.floor(p.z)}`);
      const clouds=[...client.entities.values()].filter(e=>e.name==='area_effect_cloud'&&e.position&&
        Math.abs(e.position.y-p.y)<3&&Math.hypot(e.position.x-p.x,e.position.z-p.z)<(e.metadata?.radius||3)+2);
      if(clouds.length)return {action:onPillar&&!pillarExit(client,p)?{skill:'descendPillar',args:{count:1}}:
        {skill:'evade',args:{from:{...clouds[0].position},digEscape:false}},priority:1000,reason:'Move out of the observed dragon breath.'};
      if(!onPillar&&o.self.onGround&&o.self.health>0){
        const projectile=incomingDragonFireball(client,p);
        if(projectile)return {action:{skill:'evade',args:{from:projectile.from,entityId:projectile.entityId,dragonFireball:true,digEscape:false}},
          priority:985,reason:'Sidestep a visible incoming dragon fireball on a clear supported lane.'};
      }
      // The server can keep a defeated dragon's old phase for another
      // tick. Real clouds and projectiles above still need attention.
      const death=o.endgame?.dragonDeath;
      const dragon=[...client.entities.values()].find(e=>e.name==='ender_dragon'&&[5,6,7].includes(e.metadata?.phase)&&
        e.metadata.health!==0&&!(death?.confirmed&&death.entityId!=null&&String(death.entityId)===String(e.id)));
      const phase=dragon?.metadata?.phase;
      roarAt=phase===7?(roarAt??clock()):null;
      const head=perchedDragonHead(dragon);
      const blade=['iron_sword','diamond_sword','netherite_sword'].some(n=>o.inventory?.['minecraft:'+n]);
      const canFinish=canFinishMelee(o);
      const immediateAxe=o.self.health<10&&phase===6&&head&&dist(p,head)<5&&
        hasPreparedAxe(client)&&canFinishMelee(o,true);
      const pinned=!onPillar&&phase===6&&head&&Math.abs(head.y-p.y)<2.5&&
        Math.hypot(head.x-p.x,head.z-p.z)<1.25;
      // Stop a long approach immediately when the rotating head comes into
      // reach. Do not wait for a cooldown, a jump or a final navigation cell.
      if(!onPillar&&blade&&head&&!dragonBowReady(o,client)&&
         (o.self.health>=15||canFinish||immediateAxe||pinned&&o.self.health>=10)&&(phase===6||phase===7&&clock()-roarAt<1000)&&
         performance.now()>=(client.nextAttackAt??0)&&!o.entities?.some(e=>e.name==='end_crystal')){
        const eye={...p,y:p.y+1.62};
        if(swordContact(eye,head,q=>client.world.blockAt(q))&&(o.self.onGround!==false||shallowKnockback(client,p))){
          return {action:{skill:'attackDragon',args:{entityId:dragon.id,critical:false,...(hasPreparedAxe(client)?{useHeldAxe:true}:{})}},priority:965,
            reason:'Strike the head while it is within reach on the approach.'};
        }
      }
      // Retreat from the projected breath point before the cloud spawns.
      if(pinned&&o.self.health<15)return {priority:955,action:{skill:'evade',args:{from:head,digEscape:false}},
        reason:'Break contact with the rotating head before the next hit.'};
      if(phase===6)return {action:null,reason:'No breath attack in progress.'};
      if(!onPillar&&head&&Math.abs(p.y-head.y)<8){
        if(phase===7&&clock()-roarAt<1000&&(o.self.health>=16||canFinish)&&blade&&
          !dragonBowReady(o,client)&&dist({...p,y:p.y+1.62},head)<4)
          return {action:null,reason:'The head is still within a short sword approach.'};
        const spot={x:head.x+(head.x-dragon.position.x)*.38,y:p.y,z:head.z+(head.z-dragon.position.z)*.38};
        if(Math.hypot(p.x-spot.x,p.z-spot.z)<7)return {action:{skill:'evade',args:{from:spot,digEscape:false}},
          priority:980,reason:'Leave the projected breath area during the roar.'};
      }
      // The dragon policy controls close approaches to cages. An airborne
      // tick during a jump-place is not a request to run off the pillar.
      return {action:null,reason:'No nearby breath cloud. Keep the current supported approach.'};
    }
    const decision = dragonDecision(o);
    return decision.mode === 'evade' && decision.target ? { action: { skill: 'evade', args: { from: decision.target } }, priority: 1000, reason: decision.reason } : { action: null, reason: "No observed immediate danger End." };
  } };
}

export { air as isPortalAir };
