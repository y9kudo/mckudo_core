// Distinguish measured damage from a missing measurement in multi-head replay.
const adverse=sample=>Array.isArray(sample.y)
  ? sample.y[0]===1 || sample.mask[2] && sample.y[2]>0
  : sample.y===1;
const same=(a,b)=>a.every((v,i)=>v===b[i]);

/** Retain a limited minority of older outcomes. Every eighth eviction is
 * unconditional, so even a rare event ages out without explicit counterexamples.
 * Several contradictory observations at the same features retire old evidence
 * earlier. The learning rate, sample count and gradient budget are unchanged.
 */
export function learnOutcome(replay,sample,sequence,capacity,budget,train){
  replay.push(sample);
  const harm=adverse(sample);
  if(replay.length>capacity){
    let evict=0;
    if(sequence%8!==0){
      const first=adverse(replay[0]);
      let count=0,alternative=-1;
      for(let i=0;i<replay.length;i++){
        if(adverse(replay[i])===first)count++;
        else if(alternative<0)alternative=i;
      }
      if(count<=capacity/8 && alternative>=0)evict=alternative;
    }
    replay.splice(evict,1);
  }
  const buckets=[[],[]];
  let matches=0,opposite=-1;
  for(let i=0;i<replay.length;i++){
    const s=replay[i],bad=adverse(s);
    buckets[Number(bad)].push(s);
    if(!same(s.x,sample.x))continue;
    if(harm===bad)matches++;
    else {opposite=i;matches=0;}
  }
  if(opposite>=0&&matches>=4){
    const bucket=buckets[Number(!harm)];
    bucket.splice(bucket.indexOf(replay[opposite]),1);
    replay.splice(opposite,1);
  }
  train(sample);
  const size=Math.min(budget,replay.length);
  const rare=buckets[0].length<buckets[1].length?0:1;
  const count=buckets[rare].length;
  // Limit oversampling: an isolated incident gets at most one draw, never
  // a whole batch. Draw without replacement within each outcome group.
  const quota=Math.min(count,Math.max(Math.round(size*count/replay.length),
    Math.min(Math.floor(size/4),Math.ceil(count/4))));
  const draws=rare===0?[quota,size-quota]:[size-quota,quota];
  const index=[0,0];
  for(let i=1;i<=size;i++){
    const k=Math.floor(i*draws[1]/size)>index[1]?1:0;
    const pool=buckets[k];
    const offset=sequence%pool.length;
    train(pool[(offset*37+Math.floor(index[k]++*pool.length/draws[k]))%pool.length]);
  }
}

/** Keep inference bounded at 64 probes, including the newest examples
 * and representatives of retained older contexts. */
export function replayDistance(replay,x){
  let best=x.length;
  const n=replay.length, probes=Math.min(64,n);
  for(let i=0;i<probes;i++){
    const at=i<32?n-1-i:Math.floor((i-32)*(n-32)/(probes-32));
    const y=replay[at].x;
    let sum=0;
    for(let j=0;j<x.length&&sum<best;j++)sum+=(y[j]-x[j])**2;
    best=Math.min(best,sum);
    if(!best)break;
  }
  return Math.sqrt(best/x.length);
}
