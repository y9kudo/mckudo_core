import {maximumDurability} from './durability.js';

// Damage moved from the slot's NBT compound to a data component.
export function itemDamage(item) {
  const damage=item?.raw?.components?.find(c=>c.type==='damage')?.data??
    item?.raw?.nbtData?.value?.Damage?.value??0;
  return Number.isSafeInteger(damage)&&damage>0?damage:0;
}

export function remainingDurability(item, registry) {
  const custom=item?.raw?.components?.find(c=>c.type==='max_damage')?.data;
  const maximum=Number.isSafeInteger(custom)&&custom>0?custom:maximumDurability(registry.items[item?.type],registry);
  if (!maximum) return Infinity;
  return maximum - itemDamage(item);
}
// Harvest restrictions such as incorrect_for_wooden_tool contain tool
// names, but are never evidence that a block is made of wood.
function miningMaterials(block){
  if(block.material==='plant'&&['coarse_dirt','podzol'].includes(block.name))return ['dirt'];
  return String(block.material||'').split(';').filter(s=>s&&!s.startsWith('incorrect_for_'));
}
export function miningTime(registry, block, item, { onGround = true } = {}) {
  if (!block.diggable || block.hardness < 0) throw new Error("This block cannot be mined.");
  const harvestable = !block.harvestTools || Object.hasOwn(block.harvestTools, item?.type);
  const materials=miningMaterials(block);
  // Some 1.21 block entries retain only the minimum-tier restriction.
  // A positive pickaxe harvest mapping still identifies the mining family.
  if(!materials.length&&block.harvestTools&&harvestable&&
     registry.items?.[item?.type]?.name?.endsWith('_pickaxe'))materials.push('mineable/pickaxe');
  const speed=Math.max(1,...materials.map(s=>registry.materials[s]?.[item?.type]||1));
  const ticks = block.hardness === 0 ? 1 : Math.ceil(block.hardness * (harvestable ? 30 : 100) / speed * (onGround ? 1 : 5));
  return { milliseconds: (ticks + 1) * 50, harvestable };
}
// Use the last mining action only on unmodified, readily replaceable picks.
// All other tools retain the default one-point durability reserve.
function expendable(item,registry){
  return /^(stone|wooden)_pickaxe$/.test(item.name)&&registry.items[item.type]?.name===item.name&&
    remainingDurability(item,registry)===1&&!item.raw?.nbtData&&!item.raw?.removeComponents?.length&&
    item.raw?.components?.length===1&&item.raw.components[0].type==='damage';
}
export function chooseMiningTool(registry, block, items, { held = null, onGround = true, preservePickaxeTier,requireHarvest=true,finishBasicPickaxes=false } = {}) {
  if(typeof finishBasicPickaxes!=='boolean')throw new TypeError('finishBasicPickaxes must be a boolean.');
  if(typeof requireHarvest!=='boolean')throw new Error('requireHarvest: boolean.');
  if(preservePickaxeTier!==undefined&&(!Number.isInteger(preservePickaxeTier)||preservePickaxeTier<1||preservePickaxeTier>4))throw new Error('preservePickaxeTier: 1–4.');
  const candidates = [null, ...items.filter(i => remainingDurability(i, registry) > 1 ||
    finishBasicPickaxes && expendable(i,registry))].map(item => ({ item, ...miningTime(registry, block, item, { onGround }) })).filter(t => !requireHarvest||t.harvestable);
  const material = miningMaterials(block).join(';'), blockName = String(block.name || '');
  const tagged=material.match(/(?:^|;)mineable\/(pickaxe|axe|shovel|hoe)(?:;|$)/)?.[1];
  const family = tagged || (material==='rock'?'pickaxe':material==='wood'?'axe':
    /(?:dirt|grass|sand|gravel|clay|snow|mud|podzol|mycelium|farmland)/.test(material+';'+blockName) ? 'shovel'
    : /(?:wood|log|stem|hyphae)/.test(material+';'+blockName) ? 'axe'
    : /(?:stone|ore|deepslate|metal|obsidian)/.test(material+';'+blockName) ? 'pickaxe' : null);
  // A held pickaxe must not win a tie on soil: save its durability for stone.
  const suited = family ? candidates.filter(t => t.item?.name?.endsWith('_'+family)) : [];
  if (suited.length) candidates.splice(0,candidates.length,...suited);
  else if (family === 'shovel' && candidates.some(t => t.item === null)) candidates.splice(0,candidates.length,...candidates.filter(t => t.item === null));
  const tier=item=>['wooden_pickaxe','stone_pickaxe','iron_pickaxe','diamond_pickaxe','netherite_pickaxe'].indexOf(item?.name?.replace(/^minecraft:/,''));
  const ordinary=preservePickaxeTier===undefined?[]:candidates.filter(t=>tier(t.item)<preservePickaxeTier);
  const selected=ordinary.length?ordinary:candidates;
  if(finishBasicPickaxes&&family==='pickaxe'){
    const worn=selected.find(t=>t.harvestable&&t.item&&expendable(t.item,registry));
    if(worn)return worn;
  }
  selected.sort((a,b) => a.milliseconds - b.milliseconds || Number(b.item?.slot === held?.slot) - Number(a.item?.slot === held?.slot));
  return selected[0] ?? null;
}

/** Compare clearance routes using the executor's tool choice, once per material per decision. */
export function clearanceCost(client,preservePickaxeTier=2) {
  const costs=new Map();
  let items;
  return block=>{
    if (!costs.has(block.name)) {
      const tool=client?.registry && client.inventory?.items && block.diggable && chooseMiningTool(
      client.registry,block,items??=client.inventory.items(),{requireHarvest:false,preservePickaxeTier:preservePickaxeTier||undefined,
        finishBasicPickaxes:client.options?.finishBasicPickaxes});
      const duration=Number.isFinite(tool?.milliseconds)?tool.milliseconds:Math.max(.1,block.hardness??1)*1000;
      costs.set(block.name,duration);
    }
    return costs.get(block.name);
  };
}
