import test from 'node:test';
import assert from 'node:assert/strict';
import {chooseOffer,tradeVillager} from '../src/villager.js';

const items=[null,'stick','emerald','arrow','bow'].map((name,id)=>({id,name,stackSize:64}));
const registry={items,itemsByName:Object.fromEntries(items.slice(1).map(t=>[t.name,t]))};
const slot=(itemId,itemCount)=>({itemId,itemCount,components:[]});
const trade={inputItem1:slot(2,1),outputItem:slot(3,16),maximumNbTradeUses:12,nbTradeUses:0};
const request={pay:'minecraft:emerald',receive:'minecraft:arrow',maxCost:1,minOutput:16};
test('the merchant accepts only the requested item pair and sufficient quantity within the budget',()=>{
  for(const fields of [{inputItem1:slot(1,1)},{inputItem2:slot(1,1)},{outputItem:slot(3,15)},
    {outputItem:slot(1,16)},{specialPrice:1},{tradeDisabled:true},{nbTradeUses:12},{demand:20,priceMultiplier:.05}]){
    assert.equal(chooseOffer([{...trade,...fields}],registry,request),null);
  }
  assert.deepEqual(chooseOffer([{...trade,tradeDisabled:true},trade],registry,request),{index:1,cost:1,from:'emerald',to:'arrow',count:16});
  assert.throws(()=>chooseOffer([trade],registry,{...request,maxCost:0}),/maximum payment/);
});
test('discounted offers and the amount per payment are considered before selecting one exchange',()=>{
  const expensive={...trade,outputItem:slot(3,24),specialPrice:1};
  assert.equal(chooseOffer([expensive,trade],registry,{...request,maxCost:2}).index,1);
  assert.equal(chooseOffer([{...expensive,specialPrice:-2},trade],registry,request).index,0);
});
test('no trading with players, children, other dimensions or occupied windows',async()=>{
  const state={dimension:'minecraft:overworld',health:20,status:'ready'};
  for(const variant of [{name:'player'},{name:'villager',metadata:{is_baby:true}},{name:'villager',busy:true},{name:'villager',wrongWorld:true}]){
    const c={state:{...state,...(variant.wrongWorld?{dimension:'minecraft:the_nether'}:{})},inventory:{},containers:{current:variant.busy},entities:new Map([[4,variant]])};
    await assert.rejects(tradeVillager(c,{entityId:'4',...request},new AbortController().signal),/adult villager/);
  }
});
