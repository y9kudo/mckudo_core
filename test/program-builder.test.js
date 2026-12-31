import test from 'node:test';
import assert from 'node:assert/strict';
import { ProgramBuilder } from '../src/dashboard-public/program-builder.js';
import { validateAgentProgram } from '../src/agent-program.js';

const program = (...nodes) => ({ schemaVersion: 1, name: 'Import', nodes });
const move = { id: 'walk', type: 'navigate', position: { x: 3, y: 64, z: 8 } };
const choice = { id: 'choice', type: 'if', condition: { fact: '/self/health', gte: 14 }, then: [] };

// Exercise editor handlers without a browser or a Minecraft connection.
function editor(t, value) {
  const elements = [];
  const previous = globalThis.document;
  t.after(() => {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  });
  const createElement = tag => {
    const element = {
      tag, dataset: {}, classList: { add() {}, toggle() {} },
      append() {}, prepend() {}, replaceChildren() {},
      setAttribute(key, value) { this[key] = value; }
    };
    elements.push(element);
    return element;
  };
  globalThis.document = { createElement };
  const messages = [];
  const builder = new ProgramBuilder(createElement('main'), { onMessage: message => messages.push(message) });
  builder.load(value);
  function select(id) {
    elements.length = 0;
    builder.selected = id;
    builder.renderInspector();
    return elements;
  }
  return { builder, select, messages };
}

test('an optional else branch accepts a drop and a rejected move leaves the source intact', t => {
  const { builder } = editor(t, program(choice, move));
  builder.move('walk', 'choice', 'inside', 'else');
  const expected = program({ ...choice, else: [move] });
  assert.deepEqual(validateAgentProgram(builder.document()), expected);
  assert.throws(() => builder.move('walk', 'choice', 'inside', 'children'), /branch/);
  assert.deepEqual(builder.document(), expected);
});

test('the editor rejects invalid group lists before replacing a draft', t => {
  const original = program(move);
  const { builder } = editor(t, original);
  for (const bad of [{ ...choice, else: null }, { ...move, type: ['navigate'] }, { id: 'group', type: 'parallel' }]) {
    assert.throws(() => builder.load(program(bad)));
    assert.deepEqual(builder.document(), original);
  }
  const large = program({ id: 'note', type: 'action', action: { skill: 'custom', args: { text: '\u2603'.repeat(21000) } } });
  assert.throws(() => builder.load(large), /60 KB/);
  assert.deepEqual(builder.document(), original);
});

test('navigation controls reflect the executor defaults and preserve an explicit opt-out', t => {
  const { builder, select } = editor(t, program(move));
  const controls = () => select('walk').filter(el => el.type === 'checkbox');
  const inputs = controls();
  assert.deepEqual(inputs.map(el => el.checked), [true, false]);
  inputs[0].checked = false;
  inputs[0].onchange();
  assert.equal(builder.document().nodes[0].bridge, false);
  assert.deepEqual(controls().map(el => el.checked), [false, false]);
});

test('adding or renaming resource rows preserves existing counts', t => {
  const targets = { 'minecraft:stone_pickaxe': 3, '#logs': 4 };
  const { builder, select, messages } = editor(t, program({ id: 'items', type: 'resources', targets }));
  select('items').find(el => el.textContent === '+ Resource').onclick();
  select('items').find(el => el.textContent === '+ Resource').onclick();
  assert.match(messages.at(-1), /empty row/);
  const names = select('items').filter(el => el['aria-label'] === 'Item or class');
  assert.equal(names.length, 3);
  const added = names.find(el => el.value === '');
  added.value = '#logs';
  added.onchange();
  assert.match(messages.at(-1), /already/);
  assert.equal(added.value, '');
  added.value = 'minecraft:furnace';
  added.onchange();
  assert.deepEqual(validateAgentProgram(builder.document()).nodes[0].targets, { ...targets, 'minecraft:furnace': 1 });
});
