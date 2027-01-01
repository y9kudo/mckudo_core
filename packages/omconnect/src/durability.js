// The bundled protocol 766 registry reports 1 for every damageable item.
// These vanilla values agree on both sides of that release (765 and 767).
// Keep the fallback local to the reader so no registry, plugin or slot changes.
const vanilla766=new Map(Object.entries({
  carrot_on_a_stick:25,warped_fungus_on_a_stick:100,flint_and_steel:64,
  fishing_rod:64,brush:64,trident:250,shears:238,shield:336,
  turtle_helmet:275,bow:384,elytra:432,crossbow:465
}));
for(const [material,max] of Object.entries({wooden:59,golden:32,stone:131,iron:250,diamond:1561,netherite:2031})){
  for(const tool of ['sword','axe','pickaxe','shovel','hoe'])vanilla766.set(material+'_'+tool,max);
}
for(const [material,scale] of Object.entries({leather:5,golden:7,chainmail:15,iron:15,diamond:33,netherite:37})){
  for(const [part,base] of Object.entries({helmet:11,chestplate:16,leggings:15,boots:13}))
    vanilla766.set(material+'_'+part,base*scale);
}

export function maximumDurability(definition,registry) {
  const maximum=definition?.maxDurability;
  if(maximum===1&&registry?.version?.version===766)return vanilla766.get(definition.name)??maximum;
  return maximum;
}
