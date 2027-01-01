import test from 'node:test';
import assert from 'node:assert/strict';
import data from 'minecraft-data';
import {catalogFromMinecraftData} from '../src/catalog.js';
import {remainingDurability,chooseMiningTool,miningTime} from '../packages/omconnect/src/equipment.js';

function makeItem(registry,name,damage=0,maximum){
  const components=[{type:'damage',data:damage}];
  if(maximum!==undefined)components.push({type:'max_damage',data:maximum});
  return {name,type:registry.itemsByName[name].id,count:1,raw:{components}};
}

test('both protocol 766 releases agree with adjacent vanilla durability tables without mutating registries',()=>{
  const before=data('1.20.4'),after=data('1.21.1');
  for(const version of ['1.20.5','1.20.6']){
    const d=data(version),old=structuredClone(d.itemsByName.stone_pickaxe);
    const catalog=catalogFromMinecraftData({...d,recipes:{}});
    let checked=0;
    for(const i of d.itemsArray.filter(i=>i.maxDurability)){
      const max=before.itemsByName[i.name]?.maxDurability;
      assert.equal(max,after.itemsByName[i.name]?.maxDurability);
      assert.equal(remainingDurability(makeItem(d,i.name,3),d),max-3,i.name);
      assert.equal(catalog.item(i.name).maxDurability,max,i.name);checked++;
    }
    assert.ok(checked>=66);
    assert.deepEqual(d.itemsByName.stone_pickaxe,old);
    assert.equal(chooseMiningTool(d,d.blocksByName.stone,[makeItem(d,'stone_pickaxe')])?.item.name,'stone_pickaxe');
    assert.equal(chooseMiningTool(d,d.blocksByName.stone,[makeItem(d,'stone_pickaxe',130)]),null);
  }
});

test('actual slot durability and explicit custom maxima take priority over vanilla defaults',()=>{
  for(const version of ['1.20.6','1.21.1']){
    const d=data(version);
    assert.equal(remainingDurability(makeItem(d,'iron_pickaxe',9,11),d),2);
    assert.equal(remainingDurability(makeItem(d,'iron_pickaxe',0,1),d),1);
    assert.equal(remainingDurability(makeItem(d,'iron_pickaxe',9,-10),d),241);
    const one={type:0,name:'stone_pickaxe'};
    assert.equal(remainingDurability(one,{version:{version:767},items:[{...one,maxDurability:1}]}),1);
    assert.equal(remainingDurability(one,{version:{version:766},items:[{...one,maxDurability:77}]}),77);
    assert.equal(remainingDurability(one,{version:{version:766},items:[{name:'modded_pickaxe',maxDurability:1}]}),1);
  }
});

test('real mining tags take priority over misleading words in material names',()=>{
  for(const version of ['1.16.5','1.17.1','1.18.2','1.19.4','1.20.4','1.20.6','1.21.1']){
    const d=data(version),items=['iron_pickaxe','stone_shovel','stone_axe'].map(n=>makeItem(d,n));
    for(const name of ['sandstone','smooth_sandstone_stairs','powder_snow_cauldron','mud_brick_wall','packed_mud']){
      const block=d.blocksByName[name];if(!block)continue;
      assert.equal(chooseMiningTool(d,block,items,{requireHarvest:false})?.item?.name,'iron_pickaxe',version+'/'+name);
    }
    for(const name of ['sand','coarse_dirt','podzol','gravel']){
      const b=d.blocksByName[name];
      const chosen=chooseMiningTool(d,b,items,{requireHarvest:false});
      assert.equal(chosen.item.name,'stone_shovel',version+'/'+name);
      assert.ok(chosen.milliseconds<miningTime(d,b,null).milliseconds,version+'/'+name);
    }
  }
});
