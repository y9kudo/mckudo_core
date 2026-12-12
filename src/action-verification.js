const point = p => p && ['x', 'y', 'z'].every(k => Number.isFinite(p[k]));
const resource = s => typeof s === 'string' ? s.includes(':') ? s : `minecraft:${s}` : null;
const unknown = reason => ({ status: 'unknown', reason });

/** Read-only outcome checks. Absence from a sampled-block list is never evidence of air. */
export function verifyMinecraftAction(client, action, { before, after }) {
  const args = action.args || {};
  if (action.skill === 'enterPortal') {
    if (!before?.dimension || !after?.dimension || !args.dimension) return unknown('Portal dimensions are unavailable.');
    const crossed = before.dimension !== after.dimension && after.dimension === args.dimension;
    return {status:crossed?'confirmed':'unconfirmed',reason:'Checked the requested dimension against the observed transition.'};
  }
  if (before?.dimension && after?.dimension && before.dimension !== after.dimension) return unknown('Cannot compare evidence across dimensions.');
  if (['craft', 'smelt', 'gather', 'collect'].includes(action.skill)) {
    const item = resource(args.item);
    if (!item || !Object.hasOwn(before?.inventory || {}, item) || !Object.hasOwn(after?.inventory || {}, item)) return unknown('Output counts are not present in both observations.');
    const requested = action.skill === 'collect' ? 1 : args.count ?? 1;
    const start = action.skill === 'collect' ? args.beforeCount ?? before.inventory[item] : before.inventory[item];
    if (![start, after.inventory[item], requested].every(n=>Number.isSafeInteger(n) && n >= 0) || requested < 1) return unknown('Invalid inventory counts.');
    const delta = after.inventory[item] - start;
    return { status:delta >= requested ? 'confirmed':'unconfirmed', reason:`Observed ${delta} new units of ${item}, requested ${requested}.` };
  }
  if (['navigate', 'goto'].includes(action.skill)) {
    if (!point(args) || !point(after?.self?.position)) return unknown('The observed destination or character position is unavailable.');
    const range = args.range ?? 1;
    const reached = ['x', 'y', 'z'].every(k => Math.abs(Math.floor(after.self.position[k]) - Math.floor(args[k])) <= range);
    return { status: reached ? 'confirmed' : 'unconfirmed', reason: reached ? 'Fresh position is within the requested destination range.' : 'Fresh position is outside the requested destination range.' };
  }
  if (['dig','place'].includes(action.skill) && point(args)) {
    const p = Object.fromEntries(['x', 'y', 'z'].map(k => [k, Math.floor(args[k])]));
    const expected = resource(args.block) || (action.skill === 'dig' && resource((before?.world?.sampledBlocks || []).find(b => point(b.position) && ['x', 'y', 'z'].every(k => b.position[k] === p[k]))?.name));
    const actual = client.world.blockAt(p), name = resource(actual?.name || actual?.id);
    if (!expected || !name) return unknown('The requested or current block is unknown.');
    if (action.skill === 'place') {
      if (name !== expected) return {status:'unconfirmed',reason:'The requested block is absent at the destination.'};
      const props = Object.entries(args.properties ?? {});
      if (props.length && typeof actual.getProperties !== 'function') return unknown('Block properties are unavailable.');
      const confirmed = props.every(([k,v])=>String(actual.getProperties()[k])===String(v));
      return {status:confirmed?'confirmed':'unconfirmed',reason:'Checked the live block and requested properties.'};
    }
    return { status: name !== expected ? 'confirmed' : 'unconfirmed', reason: name !== expected ? 'Live block evidence confirms the targeted block changed.' : 'Live block evidence still contains the targeted block.' };
  }
  return unknown('This skill has no generic world-effect verifier; its executor and goal conditions retain responsibility.');
}
