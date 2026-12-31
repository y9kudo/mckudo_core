# Missions and bridges

A mission is a short list of goals for one Minecraft Java agent. OvermindMC plans prerequisites and chooses actions. OMConnect executes them and reports the observed result. Use a [visual program](PROGRAMS.md) for branching or repetition and a [task queue](TASK-ORCHESTRATION-V2.md) for dependencies and recovery policies.

## Check a mission offline

Use Node.js 24 and run `npm ci --ignore-scripts` in a clean checkout. On Windows, use `npm.cmd` if PowerShell cannot run `npm`. Save this as `mission.json`.

```json
[
  { "get": "#logs", "count": 3 },
  { "craft": "stone_pickaxe" },
  { "craft": "furnace" },
  { "go": { "x": 40, "y": 64, "z": -20 }, "range": 1, "bridge": false, "excavate": false }
]
```

```sh
node examples/mission.js mission.json --check
```

The check prints the validated [scenario](SCENARIOS.md) produced by `defineMission(steps)`. It does not open a connection. Use `npm run mission:check` for the bundled [first-tools mission](../examples/missions/first-tools.json). The [mission schema](../schemas/mission.schema.json) supplies editor hints. The runtime also checks normalized IDs and rejects duplicates such as `quartz` and `minecraft:quartz` in a single Nether target map.

## Choose a command

Use 1–64 steps and exactly one command per step.

| Step | Meaning |
| --- | --- |
| `{"get":"#logs","count":3}` | Reach the requested total of a class or item. Use an exact ID for a particular species. |
| `{"craft":"stone_pickaxe"}` | Obtain an exact item. The planner accounts for available tools, ingredients and stations. |
| `{"go":{"x":40,"y":64,"z":-20},"bridge":false}` | Move to a supported position in the current dimension. |
| `{"swim":{"x":4,"y":62,"z":7}}` | Swim to the specified cell subject to clearance and air checks. |
| `{"nether":{"blaze_rod":2,"quartz":4}}` | Obtain 1–32 exact item targets while already in the Nether. This step does not enter a portal. |

For `get` and `craft`, `count` defaults to 1. Counts must be integers from 1 to 4096. An item without a namespace uses `minecraft:`. A resource goal checks totals, including suitable equipment. If you have one furnace already, `{"craft":"furnace","count":2}` requires one more. A later step may consume earlier supplies. To require several items at the same time, combine them in a single program `resources` block.

## Run on a permitted server

Replace the example coordinates first. Running `node examples/mission.js mission.json` without `--check` starts the mission. The example uses Java 1.21.1, offline authentication, `127.0.0.1:25565` and a ten-minute deadline by default. It reads `MC_HOST`, `MC_PORT`, `MC_USER`, `MC_WORLD` and `MC_TIMEOUT_MS`. Choose a stable, distinct world ID for each world. Use the JavaScript API for other connection settings.

Save this example as `my-agent.mjs` beside `mission.json` in the checkout or in an application with [OvermindMC installed](../README.md#use-the-library-in-javascript).

```js
import { readFile } from 'node:fs/promises';
import { createMinecraftAgent, defineMission } from 'overmindmc';

const steps = JSON.parse(await readFile(new URL('./mission.json', import.meta.url), 'utf8'));
defineMission(steps);
const agent = createMinecraftAgent({
  name: 'Atlas',
  worldId: 'my-survival-world',
  connection: { host: '127.0.0.1', port: 25565, version: '1.21.1', auth: 'offline' }
});

try {
  const result = await agent.mission(steps, { timeoutMs: 600000 });
  console.log(result.inventory);
} finally {
  await agent.close();
}
```

Use one mission at a time. The shortcuts `agent.get('#logs', 3)`, `agent.craft('stone_pickaxe', 1)`, `agent.goTo(position, options)` and `agent.swimTo(position, options)` use the same controllers. The deadline covers the connection and the mission, from 1,000 to 1,800,000 ms. Pass an `AbortSignal` as `signal` or call `await agent.pause()` to stop. Closing the agent releases the connection. Completed world changes persist.

## Navigation and bridges

Use integer foot coordinates. `range` is the tolerance on each axis, from 0 to 8, with a default of 1. Set it to 0 for the exact cell. Arrival requires ground support. If the dimension changes, choose a new goal in that dimension.

The goal controller plans bounded segments with a 32-block search distance, 4,096 nodes and a 2.5-second planning deadline. It checks observed support, clearance, health and current obstacles. An intermediate segment can finish while the overall goal remains active. A custom controller using `planRoute` can request intermediate targets with `allowPartial: true`. For [scenario integration](SCENARIOS.md), a `navigationFactory(step)` supplies `react(observation)` and `recordResult(event, action)`. Return `null` from the reactor only on observed arrival.

Bridging defaults to **on** and excavation defaults to **off**. For an existing path, set both flags to `false`. This limits the navigation step. Separate resource goals can still mine blocks or place stations. Respect [protected regions](BUILDINGS-AND-PVP.md).

With bridging enabled, the planner can request extra stone when suitable blocks are missing. OMConnect chooses expendable blocks, checks placement and inventory changes, and waits for confirmed support before moving on. Unknown terrain and a deep drop require the same support checks. If progress stops, inspect `agent.snapshot().taskState` for the failed step and compare current inventory, nearby terrain and route settings before retrying.

## Verification

Run `npm run check` for the kernel and client suites. For focused checks, run `node --test test/mission-navigation.test.js test/swim-mission.test.js test/nether.test.js`. Simulated movement and a successful JSON check leave actual resource availability and live server behavior unverified.
