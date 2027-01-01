# Playing with Arthas

Arthas can pause an expedition, follow one player and exchange supplies in Survival. He answers in English through ordinary Minecraft chat. The dialogue runs locally and needs no API key.

## Try it in a local world

Use a fresh Survival character for the [expedition example](FULL-EXPEDITION.md). Choose a bot name different from the player name. This example uses a trusted local Java 1.21.1 server, with offline authentication.

```powershell
$env:MC_HOST='127.0.0.1'
$env:MC_PORT='25565'
$env:MC_NAME='ArthasV1'
$env:MC_WORLD_ID='our-survival-world'
npm.cmd run expedition:check -- --coop=Alex
npm.cmd run expedition:full -- --coop=Alex --recover-drops=3
```

Replace `Alex` with your Minecraft name. The first command previews the configuration offline. The second starts an expedition. Say **Arthas, follow me** in game to team up. Add `--follow` to start in co-op immediately. With no `--coop` flag the example installs no player chat handler.

The example starts with empty inventory and gear. If your application already owns a connected client or a campaign checkpoint, use the SDK directly.

## Talk to Arthas

Use `Arthas` or the bot's configured name. You can put the name first or after a comma at the end of a question. Capitalization and common punctuation are optional. The player command vocabulary is deliberately bounded.

| Say this in chat | What happens |
| --- | --- |
| `Arthas, follow me` | Pause solo plans and travel together. |
| `Arthas, stay here` | Hold position. Eating and self-defense still take priority. |
| `Arthas, resume` | Follow again. |
| `Arthas, where are you?` | Get his position and dimension when you are the only two listed players. |
| `Arthas, come to -12 71 43` | Set a nearby meeting point if the server has stopped sending your position. |
| `Arthas, what can you spare?` | Hear up to three materials he can share after keeping reserves. |
| `How much food do you have, Arthas?` | Count his whole supply, including reserves. Try asking about torches or iron too. |
| `Arthas, give me 12 cobblestone` | Receive up to 12 spare blocks on clear ground. |
| `Arthas, I'm hungry` | Ask for up to two meals. |
| `Arthas, gather 3 logs` | Collect nearby natural wood and share the surplus. |
| `Arthas, what do you need?` | Hear a current shortage, including materials for unfinished equipment. |
| `Arthas, I have bread` | Offer food. Hold the item and press Q near him. |
| `Arthas, take this` | Offer an item without naming it, including tools or armor. |
| `Arthas, cancel` | Clear the current request. |
| `Arthas, status` | Hear his activity, health and food level. |
| `Arthas, how far away are you?` | Estimate the distance to your tracked avatar in blocks. |
| `Arthas, what time is it?` | Read the Overworld clock. |
| `Arthas, tell me a joke` | Get a short joke. Try `any advice?` or `thanks` too. |
| `Arthas, quiet` / `Arthas, talk again` | Mute and restore replies. Instructions still work while muted. |
| `Arthas, help` | Get a command example. |
| `Arthas, solo` | End co-op and continue from the paused stage. |

### A two-way supply run

1. Walk to a natural tree or an exposed ore vein and ask Arthas to gather a material. He checks nearby blocks, tools, hazards and protected areas. He takes one block at a time and stays within nine blocks of the partner when selecting a source.
2. Stand on level ground about two to three blocks apart. Leave room in your inventory. Arthas looks toward you before dropping ordinary items. A wall, an unsafe landing spot or another nearby player can interrupt the handoff.
3. Ask what he needs. Say `Arthas, I have 4 bread`, select the bread and drop it. Arthas checks both the pickup event and his inventory before acknowledging the gain.

Use `give me` for items already in his pack and `gather` for local harvesting. Supported harvests include natural logs, stone for cobblestone, deepslate, dirt, coal and exposed iron, gold or copper ore. A gathering request uses existing surplus first. It expires after two minutes or 64 mining attempts. A new request replaces it. Without a safe source, he reports the shortage or shares a smaller amount.

A request covers 1–64 units of a single material per handoff. Generic requests such as `food` and `logs` select a matching stack type. He preserves food, fuel, wood, building blocks, current objectives and equipment ingredients. Weapons, armor, custom stacks and progression items stay in his pack. You can donate gear to him. A confirmed outgoing drop measures the decrease in his inventory. Only the receiver can verify it reached their own pack. An interrupted handoff is never replayed automatically.

## Embed the mode

```js
import { createEndExpedition, fullExpeditionScenario } from 'overmindmc';

const expedition = createEndExpedition({
  client, // A connected OMConnect client
  worldId: 'our-survival-world',
  scenario: fullExpeditionScenario({returnHome: true}),
  companion: {player: 'Alex', start: 'solo'}
});

expedition.brain.start();
// Later, inspect the latest counters or switch modes from your own UI.
const status = expedition.companion.snapshot();
expedition.companion.setMode('follow');
// During application shutdown, await expedition.brain.stop() and client.close().
```

`createMinecraftBrain` accepts the same `companion` option. Its optional `getTargets` callback supplies current inventory goals. An expedition derives those targets from its current stage. Set `start` to `solo`, `follow` or `stay`. An optional `uuid` pins a known partner from the outset. Otherwise the first unique matching player-list entry supplies the UUID for that session.

The brain schedules one physical action at a time. During co-op, solo policies for gathering, loot, storage, camp and progression pause. Eating, equipment, PvE defense and End safety remain available. Player attacks are disabled for the companion profile. Applications that add their own rules, goals or workflows should gate those separately. Use `createPlayerCompanion` directly for a custom scheduler. Add its `reactor` to the core, call `attach(core)` and invoke the returned detach function at shutdown.

The companion snapshot exposes the mode, partner identity, active request, meeting point, movement count, blocked attempts, chat counters, inventory changes and whether co-op has ever been used in this session. Returning to solo preserves that evidence. Keep `coopUsed` in your report across process restarts. A joint run cannot count toward an unassisted campaign.

## Travel and communication limits

- On level ground the bot follows a moving entity using live physics frames. On uneven ground it plans short walking routes. Following alone does not dig, bridge or teleport. A player can still outrun it or cross terrain it cannot traverse.
- When the partner disappears, the bot waits. A meeting point lasts 90 seconds and must be within 128 blocks in the current dimension. The bot returns to tracking as soon as it sees the player. It never infers a location from a tab-list entry.
- Messages are ordinary server chat and may be visible to other players. Use a trusted server. The bot checks the player-list name and sender UUID and ignores system text. Offline-mode servers cannot authenticate a real-world account. A server or proxy that rewrites player messages as system text will disable chat controls.
- Dialogue uses local English sentences grouped by situation. It rotates sentence pairs before repeating them, limits chat frequency and reacts to concrete events such as low health, hostile mobs, daybreak and long trips. The current library has 55 topics and 5,553 distinct combinations at fixed item names, quantities and coordinates. Chat lines never become server commands.
