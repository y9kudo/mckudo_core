import { createRequire } from 'node:module';
import protodef from 'protodef';
import nbt from 'prismarine-nbt';
const require = createRequire(import.meta.url);
let cached;
export const nativeSlotPacket=name=>['declare_recipes','entity_equipment','entity_metadata',
  'window_items','set_slot','trade_list','advancements'].includes(name);

function compile(definition,direction){
  const compiler = new protodef.Compiler.ProtoDefCompiler();
  compiler.addTypes(require('minecraft-protocol/src/datatypes/compiler-minecraft.js'));
  compiler.addProtocol(definition, ['play', direction]);
  nbt.addTypesToCompiler('big', compiler);
  return compiler.compileProtoDefSync();
}

/** Isolated 1.21.1 reader: never mutate minecraft-data or the protocol library cache.
 * Upstream correction: PrismarineJS/minecraft-data#1291 (recipe serializer IDs).
 */
export function recipeProtocol(registry) {
  if (!['1.21','1.21.1'].includes(registry.version.minecraftVersion)) throw new Error('Recipe compatibility: Java 1.21/1.21.1 only.');
  if (cached) return cached;
  const definition = structuredClone(registry.protocol);
  const fields = definition.play.toClient.types.packet_declare_recipes[1][0].type[1].type[1];
  const mapping = fields.find(f => f.name === 'type').type[1];
  const obsolete = 'minecraft:crafting_special_banneraddpattern';
  if (Object.values(mapping.mappings).includes(obsolete)) {
    mapping.mappings = Object.fromEntries(Object.values(mapping.mappings).filter(n => n !== obsolete).map((n, i) => [i, n]));
    delete fields.find(f => f.name === 'data').type[1].fields[obsolete];
  }
  // Protocol 767 ends potion_contents immediately after the effect list.
  // Reading a name flag here eats a following slot or runs out of bytes.
  const potion=definition.types.SlotComponent[1].find(f=>f.name==='data').type[1].fields.potion_contents;
  if(potion?.[1]?.at(-1)?.name==='customName')potion[1].pop();
  const proto=compile(definition,'toClient');
  let outbound;
  cached={parser:new protodef.FullPacketParser(proto,'packet',true),serializer:new protodef.Serializer(proto,'packet'),
    get outbound(){return outbound??=new protodef.Serializer(compile(definition,'toServer'),'packet');}};
  return cached;
}
