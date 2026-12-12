import {footing} from './ground-preference.js';

const clamp = (n,min,max) => Math.min(max,Math.max(min,n));
const unit = (x,z) => {
  const d=Math.hypot(x,z)||1;
  return {x:x/d,z:z/d};
};
const dot = (a,b) => a.x*b.x+a.z*b.z;
const blend = (a,b,t) => unit(a.x*(1-t)+b.x*t,a.z*(1-t)+b.z*t);
const smooth = t => t*t*(3-2*t);
const center = p => ({x:p.x+.5,y:p.y,z:p.z+.5});

/** Preview a turn from the actual body position. The eyes can turn before
 * the feet. Steering may only round a corner inside a checked walking span. */
export function groundIntent({state,from,to,next,kind,continuing,bridge,allowCurve,getBlock,corridor}) {
  const p=state.position, end=center(to);
  const distance=Math.hypot(end.x-p.x,end.z-p.z);
  const axis=unit(to.x-from.x,to.z-from.z);
  const live=unit(end.x-p.x,end.z-p.z);
  const horizontal=kind==='walk' && !bridge;
  const forward=distance>.55 && dot(axis,live)>.25 ? live : axis;
  const following=next && ['walk','jump','drop'].includes(next.kind) ? next.position : null;
  const outgoing=following ? unit(following.x-to.x,following.z-to.z) : axis;
  const bend=clamp(1-dot(axis,outgoing),0,1);
  const speed=Math.hypot(state.velocity.x,state.velocity.z);
  const preview=1.6+Math.min(1,speed*5);
  const turn=following && horizontal ? smooth(clamp(1-distance/preview,0,1))*bend : 0;
  const gaze=dot(axis,outgoing)<-.8 ? forward : blend(forward,outgoing,.8*turn);
  const sample=Math.min(distance,.85);
  const near={x:Math.floor(p.x+live.x*sample),y:to.y,z:Math.floor(p.z+live.z*sample)};
  const here={x:Math.floor(p.x),y:to.y,z:Math.floor(p.z)};
  const exposed=horizontal && (footing(here,getBlock).exposed || footing(near,getBlock).exposed);
  const height=kind==='drop' ? -Math.min(2.6,.8+(from.y-to.y)*.5)
    : kind==='jump' ? .85 : bridge ? -2.4 : exposed ? -1.35
    : following ? clamp(following.y-to.y,-1,1)*smooth(clamp(1-distance/3,0,1))-.18 : -.18;
  const look={x:p.x+gaze.x*5,y:p.y+1.62+height,z:p.z+gaze.z*5};
  const aim={...end};
  if (allowCurve && horizontal && state.onGround && continuing && next?.kind==='walk' &&
      next.position.y===to.y && !exposed && turn>.04 && dot(axis,outgoing)>=0 && distance>.4) {
    // Limit the lead to the inside of the waypoint's arrival disc. Check the
    // tangent from here and its continuation before allowing lateral input.
    const lead=Math.min(.26,turn*.42);
    const candidate={...end,x:end.x+outgoing.x*lead,z:end.z+outgoing.z*lead};
    const clear=(a,b)=>corridor(a,{x:b.x-a.x,z:b.z-a.z},Math.hypot(b.x-a.x,b.z-a.z));
    if (clear(p,candidate) && clear(candidate,center(next.position))) Object.assign(aim,candidate);
  }
  const yaw=(state.yaw||0)*Math.PI/180;
  const facing=dot({x:-Math.sin(yaw),z:Math.cos(yaw)},forward);
  const along=Math.max(0,dot(state.velocity,live));
  const stopDistance=along/Math.max(.09,1-(state.environment?.slipperiness??.6)*.91);
  const braking=!continuing && distance<Math.min(2.4,.52+stopDistance);
  const mode=bridge?'bridge':!horizontal?kind:exposed?'edge':braking?'brake':turn>.08?'turn':'walk';
  return {look,aim,mode,turnSpeed:turn>.08?330:260,turn,exposed,facing,braking,distance,stopDistance};
}

/** Shape normal movement input only. Never assign positions, velocity or yaw. */
export function applyGroundIntent(control,intent,state) {
  const output={...control};
  if (!state.onGround || ['bridge','jump','drop'].includes(intent.mode)) return output;
  let limit=1;
  if (intent.exposed) {
    output.sneak=true;
    limit=.95;
  }
  if (intent.turn>.08) limit=Math.min(limit,1-.42*intent.turn);
  if (intent.facing<.7) limit=Math.min(limit,clamp(.48+.48*intent.facing,.12,.82));
  if (intent.braking) limit=Math.min(limit,clamp((intent.distance-intent.stopDistance)*1.6,.1,.85));
  if (limit<1 || intent.turn>.02 || intent.facing<.88) {
    output.sprint=false;
    output.jump=false;
  }
  // The sprint impulse follows yaw. A small angular error on takeoff can
  // otherwise send the player into the wall of an apparently clear lane.
  if (intent.facing<.995 || state.horizontalCollision || state.food<10 || state.health<=6) output.jump=false;
  const size=Math.hypot(output.x,output.z);
  if (size>limit) { output.x*=limit/size; output.z*=limit/size; }
  return output;
}

/** Find the first as-yet-unpassed cell of a straight run, including diagonal runs. */
export function forwardIndex(steps,first,last,p) {
  if (first===last) return first;
  const a=steps[first].position,b=steps[first+1].position;
  const x=b.x-a.x,z=b.z-a.z;
  const projection=((p.x-a.x-.5)*x+(p.z-a.z-.5)*z)/(x*x+z*z||1);
  return clamp(first+Math.floor(projection+.5),first,last);
}
