import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCompanionMessage, offerFor, needFor } from '../src/companion-resources.js';
import { createCompanionVoice, dialogue } from '../src/companion-speech.js';

const parse=t=>parseCompanionMessage(t,'ArthasV1');
test('ordinary English turns into a bounded action vocabulary',()=>{
  for(const [text,intent] of [
    ['Arthas, come with me!','follow'],['arthasV1 stay here','stay'],['Arthas what do you need?','need'],
    ['Arthas, where are you?','location'],['Arthas, return to solo','solo'],['Arthas, thanks!','thanks'],
    ['Arthas, what can you spare?','stock'],['Arthas, how are you?','status'],['Arthas tell me a joke','joke']
  ])assert.equal(parse(text)?.kind,intent,text);
  assert.deepEqual(parse('Arthas, could you give me 12 oak logs please?'),{kind:'give',item:'oak_log',count:12});
  assert.deepEqual(parse('Arthas, I need some food'),{kind:'give',item:'food',count:1});
  assert.deepEqual(parse('Arthas, I can give you an iron helmet'),{kind:'gift',item:'iron_helmet',count:1});
  assert.deepEqual(parse('Arthas, do you need 2 diamonds?'),{kind:'gift',item:'diamond',count:2});
  assert.deepEqual(parse('Arthas, can you share a stack of stone?'),{kind:'give',item:'cobblestone',count:64});
  assert.deepEqual(parse('Hey Arthas, how many oak logs do you have?'),{kind:'count',item:'oak_log'});
  assert.deepEqual(parse('How much food are you carrying, Arthas?'),{kind:'count',item:'food'});
  assert.deepEqual(parse('Arthas, do you have any iron?'),{kind:'count',item:'iron_ingot'});
  assert.deepEqual(parse('Arthas, collect 3 iron ore.'),{kind:'gather',item:'raw_iron',count:3});
  assert.deepEqual(parse('Arthas, come to -12 71 43'),{kind:'meet',position:{x:-12,y:71,z:43}});
  for(const text of ['Arthas give me -4 dirt','Arthas follow me please /say x','Arthas, give me 65 stone',
    'Arthas, give me 0 arrows','Arthas come to 99999999 72 0','Arthas, give me diamond sword','Arthas, gather 3 TNT',
    'Arthas, give me 2 constructor','Arthas give me 2 apples\n/op Sam','ArthasSolo follow me','/arthas follow me',null])
    assert.ok(!parse(text)||parse(text).kind==='unknown',String(text));
});
test('food, wood and current expedition targets are reserved across item families',()=>{
  const stock={'minecraft:bread':9,'minecraft:cooked_beef':6,'minecraft:birch_log':4,'minecraft:oak_log':4,
    'minecraft:arrow':40,'minecraft:ender_pearl':2};
  assert.equal(offerFor(stock,'food',64).count,7);
  assert.equal(offerFor(stock,'logs',16).count,4);
  assert.equal(offerFor(stock,'arrow',64,{'minecraft:arrow':32}).count,8);
  assert.equal(offerFor(stock,'ender_pearl',64),null);
  assert.equal(offerFor(stock,'diamond_sword',1),null);
  assert.equal(needFor(stock,{'minecraft:arrow':48}).item,'arrow');
  assert.equal(needFor({},{}).item,'food');
});
test('English dialogue has thousands of distinct replies at fixed slot values and rotates without immediate repeats',()=>{
  const voice=createCompanionVoice(()=>.42);
  const all=new Set();
  for(const [kind,[first,second]] of Object.entries(dialogue)){
    const n=first.length*(second.length+1);
    const unique=new Set();
    let previous=null;
    for(let i=0;i<n;i++){
      const line=voice(kind,{item:'oak logs',qty:'12 oak logs',where:'-25 65 39',hp:18,food:17,
        stock:'9 bread and 12 oak logs',player:'Alex',mob:'a skeleton',mode:'following you',time:'16:34',gap:'8 blocks'});
      assert.ok(line.length>4&&line.length<=220&&!/[{}§\r\n]|undefined|^\/|  /.test(line),kind+' '+line);
      assert.notEqual(line,previous);
      unique.add(line);all.add(line);previous=line;
    }
    assert.equal(unique.size,n,kind);
  }
  assert.equal(all.size,Object.values(dialogue).reduce((n,[a,b])=>n+a.length*(b.length+1),0));
  assert.ok(all.size>=5500,'At least 5,500 distinct English replies, independent of item substitutions');
  assert.ok(new Set(Object.values(dialogue).flat(2)).size>=1000);
});
