import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import {
  createAgentProgram, createScenario, createTaskQueue, validateAgentProgram, validateScenario
} from '../overmindmc.js';

const program = (...nodes) => ({ schemaVersion: 1, name: 'Program', nodes });
const wait = (id, durationMs = 1) => ({
  id, type: 'action', action: { skill: 'wait', args: { durationMs } }
});
const stone = { id: 'stone', type: 'resources', targets: { 'minecraft:stone': 1 } };
const skills = ['wait'];

test('block and step types are strings, and an explicit else must be a list', () => {
  assert.throws(() => validateAgentProgram(program({ ...stone, type: ['resources'] })), /type/);
  assert.throws(() => validateScenario({
    schemaVersion: 1, name: 'Steps', steps: [{ ...stone, type: ['resources'] }]
  }), /type/);
  for (const value of [false, null, 0, '']) {
    assert.throws(() => validateAgentProgram(program({
      id: 'choice', type: 'if', condition: { fact: '/ready', eq: true }, then: [], else: value
    })), /group|list|array/);
  }
});

test('valid display titles survive conversion to the shorter scenario name', () => {
  for (const title of ['a'.repeat(100), '   ']) {
    const p = program({ ...stone, title });
    const controller = createAgentProgram({ program: p, scenarioFactory: scenario => {
      assert.ok(scenario.name.trim() && scenario.name.length <= 80);
      return createScenario({ scenario, taxonomy: {} });
    } });
    controller.reactor.react({ inventory: { 'minecraft:stone': 1 } });
    assert.equal(controller.snapshot().status, 'completed');
    assert.deepEqual(controller.definition(), p);
  }
});

test('a resumed repeat keeps its current progress and rechecks resources on the next iteration', () => {
  const p = program({ id: 'loop', type: 'repeat', count: 2, children: [stone, wait('pause')] });
  const make = resume => createAgentProgram({
    program: p, skills, resume,
    scenarioFactory: (scenario, memory) => createScenario({
      scenario, memory, taxonomy: {},
      resourceFactory: () => ({ react: () => ({ action: wait('gather', 12).action, reason: 'Gather stone' }) })
    })
  });
  const start = make();
  const first = start.reactor.react({ inventory: { 'minecraft:stone': 1 } });
  assert.equal(first.action.args.durationMs, 1);
  const restored = make(start.snapshot());
  const pause = restored.reactor.react({ inventory: {} });
  assert.equal(restored.snapshot().active, 'pause');
  restored.recordResult({ outcome: 'success' }, pause.action);
  restored.reactor.react({ inventory: {} });
  const boundary = restored.snapshot();
  assert.equal(boundary.nodes.find(n => n.id === 'loop').iteration, 1);
  for (const current of [restored, make(boundary)]) {
    const next = current.reactor.react({ inventory: {} });
    assert.equal(current.snapshot().active, 'stone');
    assert.equal(next.action.args.durationMs, 12);
  }
});

test('unknown observations cannot confirm negated program conditions', () => {
  const condition = { not: { fact: '/self/health', lt: 10 } };
  const loop = createAgentProgram({ skills, program: program({
    id: 'loop', type: 'until', condition, maxIterations: 2, children: [wait('pause')]
  }) });
  const tick = loop.reactor.react({});
  assert.equal(tick.action?.skill, 'wait');
  loop.recordResult({ outcome: 'success' }, tick.action);
  loop.reactor.react({ self: { health: 16 } });
  assert.equal(loop.snapshot().status, 'completed');
  const choose = testCondition => createAgentProgram({ skills, program: program({
    id: 'choice', type: 'if', condition: testCondition, then: [wait('ready')], else: [wait('missing', 2)]
  }) }).reactor.react({}).action.args.durationMs;
  assert.equal(choose(condition), 2);
  assert.equal(choose({ fact: '/self/health', exists: false }), 1);
  assert.equal(choose({ any: [condition, { fact: '/other', exists: false }] }), 1);
});

test('a failed parallel branch stops sibling proposals and preserves the failure reason', () => {
  const c = createAgentProgram({
    program: program({ id: 'both', type: 'parallel', children: [stone, wait('next')] }),
    skills,
    scenarioFactory: () => ({
      reactor: { react: () => ({ action: null }) },
      snapshot: () => ({ status: 'failed', reason: 'Resource unavailable' })
    })
  });
  assert.equal(c.reactor.react({}).action, null);
  assert.equal(c.snapshot().status, 'failed');
  assert.equal(c.snapshot().reason, 'Resource unavailable');
  assert.equal(c.snapshot().active, null);
});

test('ordinary nested program priorities stay below emergencies and preserve emergency decisions', () => {
  let node = { ...stone, priority: 100 };
  for (let i = 0; i < 8; i++) node = { id: 'group-' + i, type: 'sequence', priority: 100, children: [node] };
  const proposal = priority => createAgentProgram({
    program: program(node),
    scenarioFactory: () => ({
      reactor: { react: () => ({ action: wait('a').action, priority }) },
      snapshot: () => ({ status: 'running' })
    })
  }).reactor.react({}).priority;
  assert.equal(proposal(20), 899);
  assert.equal(proposal(950), 950);
});

test('equal-priority tasks rotate even if each needs several turns', () => {
  const tasks = ['a', 'b', 'c'].map((id, i) => ({ ...wait(id, i + 1), title: id, mode: 'parallel' }));
  const queue = createTaskQueue({ tasks, skills });
  const events = new EventEmitter();
  queue.attach(events);
  const order = [];
  for (let i = 0; i < 6; i++) {
    const decision = queue.reactor.react({});
    order.push(decision.action.args.durationMs);
    events.emit('action:start', { id: queue.reactor.id, action: decision.action });
    events.emit('action:finish', { rule: queue.reactor.id, outcome: 'cancelled' });
  }
  assert.deepEqual(order, [1, 2, 3, 1, 2, 3]);
});

test('nested parallel groups rotate only the branches that actually ran', () => {
  const c = createAgentProgram({ skills, program: program({
    id: 'outside', type: 'parallel', children: [
      { id: 'inside', type: 'parallel', children: [wait('a'), wait('b')] },
      wait('c')
    ]
  }) });
  const order = [];
  for (let i = 0; i < 8; i++) {
    const decision = c.reactor.react({});
    order.push(c.snapshot().active);
    c.recordResult({ outcome: 'cancelled' }, decision.action);
  }
  assert.deepEqual(order, ['a', 'c', 'b', 'c', 'a', 'c', 'b', 'c']);
});
