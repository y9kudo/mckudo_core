import test from 'node:test';
import assert from 'node:assert/strict';
import {createCampaignJournal} from '../overmindmc.js';
const initial={scenario:{status:'running',current:'wood',completed:[],reason:"Get a tree"},self:{health:20,dimension:'minecraft:overworld'},inventory:{}};
test('campaign journal detects a stuck stage despite horizontal movement or a late first position',()=>{
  let now=0;const journal=createCampaignJournal({clock:()=>now,stallAfterMs:1000});journal.observe(initial);now=2000;
  const stalled=journal.observe({...initial,self:{...initial.self,position:{x:100,y:64,z:100}}});assert.equal(stalled.status,'stalled');assert.equal(stalled.goalConfirmed,false);
  assert.equal(journal.observe({...initial,inventory:{'minecraft:birch_log':1}}).status,'running');
});
test('new grounded levels count on descent and ascent, repeated jumps and loops cannot keep the stage alive',()=>{
  let now=0;
  const journal=createCampaignJournal({clock:()=>now,stallAfterMs:1000,maxEntries:4});
  const at=(y,onGround=true,x=0)=>journal.observe({...initial,self:{...initial.self,position:{x,y,z:0},onGround}});
  at(64);
  for(const y of [63,62,61,62,63]){
    now+=1100;
    const result=at(y);
    assert.equal(result.idleMs,0);
    assert.equal(result.entries.at(-1).y,y);
    assert.equal(result.goalConfirmed,false);
  }
  now+=1200;
  assert.equal(at(65,false).status,'stalled');
  assert.equal(at(63,true,200).status,'stalled');
  assert.equal(at(62).status,'stalled');
  assert.equal(at(63).status,'stalled');
  assert.equal(at(64).status,'running');
  assert.equal(journal.snapshot().entries.length,4);
});
test('dragon campaign cannot claim victory without observed own damage',()=>{
  const journal=createCampaignJournal({objective:'defeat-dragon'}),done={...initial,scenario:{status:'completed',current:null,completed:['dragon']},self:{health:20,dimension:'minecraft:the_end'}};
  assert.equal(journal.observe(done).status,'unverified');assert.equal(journal.observe({...done,endgame:{dragonDeath:{confirmed:true,ownDamageConfirmed:false}}}).goalConfirmed,false);
  assert.equal(journal.observe({...done,endgame:{dragonDeath:{confirmed:true,ownDamageConfirmed:true}}}).status,'completed');
});
test('journal retains bounded independent snapshots and distinguishes death',()=>{
  const journal=createCampaignJournal({maxEntries:2});for(let i=1;i<=3;i++)journal.observe({...initial,inventory:{'minecraft:birch_log':i}});
  const snapshot=journal.snapshot();assert.equal(snapshot.entries.length,2);snapshot.entries.length=0;assert.equal(journal.snapshot().entries.length,2);
  assert.equal(journal.observe({...initial,self:{...initial.self,health:0}}).status,'dead');
});
