# Seeing the world and planning a goal

## The local camera

An OMConnect agent can form a first-person image from the world it has loaded. Each pixel follows a ray from the agent's eyes. The nearest visible surface or entity supplies the label, color and distance. An unloaded cell stops the ray as unknown. A wall hides an entity behind it. The look direction, standing height and crouching or swimming pose affect the result.

The palette distinguishes terrain, water, lava, ores and entities. In the depth view, nearby surfaces appear brighter. Entities use bounding boxes. The image omits client textures, decorative lighting and the game HUD. The SDK reads no desktop pixels. It needs neither a running graphical client nor a model subscription.

The dashboard shows both images for the selected agent. The brain uses a smaller, cached view during ordinary ticks. Defense and hunting can use on-screen evidence when choosing among observed targets. The wider world model still handles urgent threats behind the agent. Collision, reach, edit and inventory checks stay local.

```js
import {writeFile} from 'node:fs/promises';
import {createMinecraftAgent, eyeFramePNG} from 'overmindmc';

const agent = createMinecraftAgent({
  name: 'Atlas', worldId: 'lab',
  connection: {host: '127.0.0.1', port: 25565, version: '1.21.1', auth: 'offline'}
});
try {
  await agent.connect();
  const frame = agent.see({width: 161, height: 91, fov: 92, range: 32});
  if (frame.status === 'ready') {
    await writeFile('eyes.png', eyeFramePNG(frame));
    await writeFile('depth.png', eyeFramePNG(frame, {depth: true}));
    console.log(frame.summary.focus, frame.summary.hazards);
  }
} finally {
  await agent.close();
}
```

Each ready frame exposes `color`, `depth`, `labels`, `palette` and `summary`. The summary includes the camera pose, center target, a left-to-right distance scan, visible entities, block coverage, hazards and the fraction of unknown pixels. `see()` returns `{status: 'waiting'}` until the client has a position. The supported image size is 5–192 by 3–108, the horizontal field of view is 35–125 degrees and the range is 2–48 blocks. Use a smaller view for frequent sampling.

### Inspect a pixel

In the dashboard, point at either camera pane or focus it and use the arrow keys. Escape returns the readout to the center. The label and distance come from the same rendered frame, so a moving target cannot mix two observations.

For a local SDK consumer, index `frame.labels[y * frame.width + x]` into `frame.palette` and read `frame.depth` at the same index. The origin is at the top left. For a browser, `eyeFrameMap(frame)` returns a legend of visible names and a Base64 string of samples. Each pixel uses two little-endian unsigned 16-bit values in row-major order, first the legend index and then the distance in hundredths of a block. An unknown cell has no measured distance. A clear ray ends at the configured range. The inspection map is local and never added to provider requests.

## Optional OpenAI, Claude or local planning

A model can propose a short mission. It can also choose the next resource from a list the local planner already computed. No requests are sent until the application configures an advisor and invokes a planning path. Use a model available to your account that supports the selected endpoint and, if enabled, images. API usage may incur charges. Keep keys in the process environment.

```js
import {createGameAdvisor, createMinecraftAgent} from 'overmindmc';

const provider = 'openai'; // 'anthropic' for Claude, or 'local'
const advisor = createGameAdvisor({
  provider,
  model: process.env.OVERMINDMC_MODEL,
  apiKey: provider === 'openai' ? process.env.OPENAI_API_KEY
    : provider === 'anthropic' ? process.env.ANTHROPIC_API_KEY : undefined,
  vision: 'eyes',
  maxCalls: 1,
  timeoutMs: 15000,
  autoPrioritize: false
});
const agent = createMinecraftAgent({
  name: 'Atlas', worldId: 'lab',
  connection: {host: '127.0.0.1', port: 25565, version: '1.21.1', auth: 'offline'},
  brainOptions: {advisor}
});
try {
  const mission = await agent.planGoal('Gather four oak logs.');
  console.log(mission, advisor.snapshot());
  // After reviewing a mission, an application can pass it to agent.run(mission).
} finally {
  await agent.close();
}
```

`planGoal()` connects the client and proposes a mission. It returns null when the provider fails or the reply fails validation. `runGoal()` requests a new proposal and starts it immediately if valid. To execute a proposal already reviewed, pass that exact mission to `agent.run()`. Call `agent.pause()` to cancel pending work.

A mission may contain one to eight inventory goals or relative moves. Each item must exist in the selected registry. Counts range from 1 through 64. Each offset is an integer vector of at most 32 blocks with observed support and headroom at its destination. Chat, arbitrary skill calls, code and server commands are outside this format. The executor checks the route again when it moves.

With `autoPrioritize: true`, an eligible resource decision can request a ranking in the background. Only a valid index can affect the order of the same local choices on a later tick. Keep a separate advisor per agent for independent budgets. Defaults are 16 total requests, a 6-second timeout and a 15-second interval between background requests. `maxCalls: 0` prevents requests. Timeouts and invalid responses leave local priorities usable.

## What leaves the process

The provider receives the goal or candidate list and a bounded summary of the dimension, health, food, camera orientation, item IDs and counts, visible terrain, hazards and entities. It excludes chat, sign text, player lists and absolute coordinates. Your own goal text and supplied images may contain private information. Review them before sending.

- `vision: false` is the default. Only structured information is sent.
- `vision: 'eyes'` adds a 129×73 PNG from the local camera.
- `vision: async ({signal}) => ({mediaType: 'image/png', data})` lets your own renderer provide a PNG or JPEG up to 1 MiB as a Uint8Array. Use a game-only frame and honor cancellation.

The OpenAI adapter uses the [Responses API with image input](https://developers.openai.com/api/docs/guides/images-vision). The Anthropic adapter uses [Claude Messages with image input](https://platform.claude.com/docs/en/build-with-claude/vision). The local adapter defaults to an OpenAI-compatible Chat Completions service on `http://127.0.0.1:11434/v1/`. No inference server or model is bundled. Provider tests use controlled responses and exercise image serialization, cancellation, error handling and local validation. They do not measure a commercial model's gameplay ability.
