# Agent programs

A program is a JSON document describing **what should happen and under which observed conditions**. The dashboard edits it as blocks; JavaScript applications execute the same document with `agent.runProgram(program, options)`.

For a short linear array of `get`, `craft` and movement commands, use a [mission](MISSIONS-AND-BRIDGES.md). The dashboard interprets arrays as manager task queues. Use a program object here.

## A first program

```json
{
  "schemaVersion": 1,
  "name": "First tools",
  "nodes": [
    {"id": "wood", "type": "resources", "targets": {"#logs": 4}},
    {"id": "tools", "type": "resources", "targets": {
      "minecraft:stone_pickaxe": 1,
      "minecraft:furnace": 1
    }}
  ]
}
```

`id` identifies a block; use a unique value containing lowercase letters, digits, `_` or `-`. `title` is optional display text. `nodes` run in order. A resources block completes when its targets are observed in inventory/equipment. It delegates recipe and source planning to the kernel, so you do not have to list every crafting click.

## Block types

| Type | Fields | Completion |
| --- | --- | --- |
| `resources` | `targets`: item/class → count | Targets observed in inventory/equipment |
| `navigate` | `position`, optional `range`, `bridge`, `excavate` | Reachable destination reached by normal navigation |
| `action` | `action: {skill, args}` | Registered action reports success |
| `scenario` | `scenario`: existing scenario document | Scenario controller reports completion |
| `sequence` | `children` | All children finish in order |
| `parallel` | `children` | All children finish through interleaved decisions |
| `if` | `condition`, `then`, optional `else` | Selected branch finishes |
| `repeat` | `count`, `children` | Children finish `count` times |
| `until` | `condition`, `maxIterations`, `children` | Condition becomes true before the iteration limit |

Each block can set `priority` from -100 to 100. One agent has one physical executor. Equally ranked branches take turns within each parallel group. If one branch fails, the group stops proposing sibling actions. Nested adjustments keep ordinary proposals below the emergency threshold of 900 and leave emergency priorities unchanged.

An `if` condition selects one branch when first reached. An `until` condition uses fresh observations. A checkpoint keeps the selected branch and progress within the current iteration. On the next iteration, resource and navigation blocks check their goals again. Applying a program replaces the selected agent's queue and resets progress. To continue a saved queue, [resume the existing tasks](TASK-ORCHESTRATION-V2.md).

For travel over existing terrain, set `bridge: false` and `excavate: false`. Bridging defaults to true and excavation defaults to false. These settings apply to the navigation block. Resource collection may still change the world.

## Conditions

Conditions use JSON Pointers into the latest observation. `/inventory/minecraft:oak_log` reads the count of that exact item. Namespace colons need no escaping. An item ID containing `/` uses `~1` in its pointer segment. An unavailable fact cannot confirm a comparison, even under `not`. Use `exists: false` to test for absence explicitly. An unconfirmed `if` takes the optional `else` branch. An `until` loop continues until confirmed or exhausted.

```json
{"fact": "/self/health", "lt": 10}
```

Available comparisons are `eq`, `ne`, `lt`, `lte`, `gt`, `gte` and `exists`; use exactly one comparison per fact. Combine conditions with `all`, `any` and `not`:

```json
{
  "all": [
    {"fact": "/time/isDay", "eq": false},
    {"fact": "/dimension", "eq": "minecraft:overworld"}
  ]
}
```

## Nested example

```json
{
  "schemaVersion": 1,
  "name": "Prepare supplies",
  "nodes": [
    {"id": "stone", "type": "until", "maxIterations": 4,
      "condition": {"fact": "/inventory/minecraft:cobblestone", "gte": 4},
      "children": [
        {"id": "gather-stone", "type": "resources", "targets": {"minecraft:cobblestone": 4}}
      ]
    },
    {"id": "equipment", "type": "parallel", "children": [
      {"id": "pickaxe", "type": "resources", "targets": {"minecraft:stone_pickaxe": 1}},
      {"id": "furnace", "type": "resources", "targets": {"minecraft:furnace": 1}}
    ]},
    {"id": "pause", "type": "repeat", "count": 2, "children": [
      {"id": "wait", "type": "action", "action": {"skill": "wait", "args": {"durationMs": 1000}}}
    ]}
  ]
}
```

This program obtains its resources through normal game actions. It can still fail when resources are unreachable, the world changes or the server rejects an action. Three consecutive action failures fail the current program leaf. A cancelled action can remain pending. A raw operation with an uncertain result, such as a transfer, may block immediately. Check its observed effect before an explicit retry.

## JavaScript integration

```js
import {readFile} from 'node:fs/promises';
import {createMinecraftAgent, validateAgentProgram} from 'overmindmc';

const agent = createMinecraftAgent({
  name: 'Atlas', worldId: 'my-world',
  connection: {host: '127.0.0.1', port: 25565, version: '1.21.1', auth: 'offline'}
});

try {
  const program = JSON.parse(await readFile('agent-program.json', 'utf8'));
  validateAgentProgram(program, {skills: agent.client.describe().skills});
  await agent.runProgram(program, {timeoutMs: 600000});
} finally {
  await agent.close();
}
```

For custom applications, `createAgentProgram({program, skills, scenarioFactory})` exposes a reactor, `recordResult(event, action)` and a snapshot of block states. Attach it through the existing task queue to keep physical results correctly attributed. The scenario factory is required for resource, movement and scenario blocks; `createMinecraftAgent` supplies the normal core controllers automatically.

Programs allow 128 blocks in total, 64 per list and eight nested group levels. Keep a dashboard import within 60,000 UTF-8 bytes. Repeats and until loops are limited to 64 iterations. Validation checks block fields, skill availability and the shape of the arguments object. Each executor checks its own arguments. A successful validation does not establish that a route, recipe or item is available in the world.
