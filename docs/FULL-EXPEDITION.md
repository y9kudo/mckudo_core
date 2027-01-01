# Running an expedition

OvermindMC supplies `fullExpeditionScenario({returnHome:true})` and `createEndExpedition()` as reusable library APIs. OMConnect executes the actions; the application owns its connection, runtime, storage and shutdown. Created by **y9kudo**.

## Start an application

Use Node.js 22.13 or later and a compatible Minecraft Java server. The current native gameplay profile is Java 1.21/1.21.1. Start with a fresh Survival player in the Overworld.

```powershell
$env:MC_HOST='127.0.0.1'
$env:MC_PORT='25565'
$env:MC_VERSION='1.21.1'
$env:MC_NAME='ArthasAgent'
$env:MC_WORLD_ID='my-survival-world'
$env:MC_REPORT='data/expedition/report.json'
npm.cmd run expedition:check
npm.cmd run expedition:full
```

`examples/expedition.js` requires an empty inventory and equipment slots. It rejects Creative mode. Decisions and crafting dependencies live in the libraries. Press Ctrl+C to stop it. A new process starts a fresh attempt. Applications can implement longer-term recovery using the controller's `exportMemory()` and `checkpoint` option.

### Play together

Add `--coop=Alex` with your own player name to enable [co-op and English chat](PLAYER-COOP.md). Add `--follow` for an immediate start. Otherwise say `Arthas, follow me` in game. The solo controller resumes its current stage on `Arthas, solo`. Co-op keeps structure protection enabled in the local example and records joint play separately from unassisted runs.

### Optional respawns on a dedicated solo world

By default a death ends the example. Add `--recover-drops` for up to five respawns on the same connection, or set a positive limit. Preview the options offline with this command.

```sh
node examples/expedition.js --active-portal --local-world --recover-smelting --recover-drops=3 --check
```

Remove `--check` for live play. A respawn keeps the same player and scenario. A disconnect ends the attempt. The report records `deaths`, `respawns`, `maxRespawns` and the latest `deathMemory`. Use a world reserved for this character. A nearby item can be picked up without an ownership marker.

## Optional survey for an already active End portal

The standard example uses the Nether and Eyes of Ender. The optional survey searches loaded terrain for an already active 3 by 3 End portal. It has no seed or destination coordinates and cannot activate an incomplete frame. Most worlds will not have a suitable portal along the route. The survey may never finish.

Inspect both variants offline from the SDK checkout.

```sh
node examples/expedition.js --active-portal --check
node examples/expedition.js --active-portal --visit-nether --check
```

The first variant omits the Nether. The second adds a compact Nether portal, a visit to gather eight netherrack and two quartz, and a return to the Overworld before searching. Both variants end at the dragon objective. In an application, pass the same scenario and options to the controller on each resume.

An automatic Nether portal needs a level foundation, a clear frame and a place to stand. In a low tunnel the expedition can climb toward open ground, scanning again after each step. If a bed or another obstruction occupies an unused site, the agent can choose a new one. Explicit origins and partially built frames stay fixed. The agent leaves conflicting blocks in place.

Before the first Nether crossing, a survey with village supplies can cook raw food on hand toward a reserve of nine meals. This check can yield when ingredients are missing or the furnace would be exposed to enemies. A recovery trip skips this preparation.

In the Nether, a miner can follow a nearby quartz deposit through dry netherrack and soul soil. Plain Nether bricks may be cut for a known deposit only with structure protection explicitly disabled. Region limits still apply. The planner preserves the floors of recorded steps, prefers thicker ground and checks both directions of an interrupted flight of straight, dry stairs. Corner stairs, upside-down stairs and unknown shapes do not qualify. Explosions can still destroy the way back.

After a death, the controller can retrace short surface segments to an observed Nether portal. It checks the frame again before entering. If the player has already entered the End during a survey, the dragon objective can retrace the open passage to the observed gateway. A reverse search starts at a verified roof opening. Every forward route is checked again. A recut ledge can require a descent of up to six blocks. The planner limits estimated damage to three health points per drop, respects stricter client limits and checks actual health after landing.

With `recoverDrops`, the default search window is 275 seconds. A return from the Overworld to a death site in the Nether or the End has a ten-minute window because the site can unload. Each Overworld observation during an active return preserves at least another 275 seconds, subject to a hard limit of 30 minutes from death. The server controls item lifetime. Save the result of `expedition.deathMemory()` separately from the controller checkpoint and pass it as `deathMemory` on resume. It records the dimension, position, time and optional `crossDimension`, `outsideAt` and `pending` fields.

An Overworld death on the return trip preserves the older End site while it is still active. Two distant sites in one dimension can be queued. In the End the agent prioritizes observed missing armour and supplies over routine shots and waiting for a perch. A nearby player disables detours for equipment outside the remembered piles. Emergency escape takes priority. With structure protection explicitly disabled a returning player without tools may cut a short side passage to break a damaging drop into smaller steps. Each cut requires a new terrain observation.

The survey can rebuild a stone pickaxe and a basic weapon if the player loses all equipment before locating a portal. In a dedicated world with structure protection disabled, a hungry, wounded player who fails to reach a herd may try a short uphill route. The agent checks each cut for hazards and other players. In the Overworld a group of visible archers can trigger a retreat after the first observed hit. A lone attacker that catches up after two retreats can trigger a close counterattack even without a weapon. This applies only to spiders and the supported zombie variants.

```js
import {activePortalExpeditionScenario, createEndExpedition} from 'overmindmc'

const scenario = activePortalExpeditionScenario({visitNether: true, returnHome: false})
const expedition = createEndExpedition({
  client, worldId, scenario, portalSurvey: true, villageSupplies: true
})
```

With `portalSurvey: true`, the controller enables `villageSupplies` by default. This can collect food, prepare ammunition, place temporary shelter or a work block and spend supplies on observed fletcher offers. Set `villageSupplies: false` to opt out. Use an account and world where these actions are permitted.

The separate `--local-world` switch is for a dedicated, fresh loopback world. It disables the client's automatic structure protection, permits spending the last durability point of basic pickaxes, enables village supplies and allows dropping surplus mining material. During a survey, extra snowballs above the reserve can also be dropped. Save the world first. Removing `--check` starts live play.

## Optional resource policies

Both options default to `false`. Use them in a dedicated world where the agent can modify terrain and operate its own furnace. Preview the exact stages and flags offline with this command.

```sh
node examples/expedition.js --active-portal --visit-nether --cool-lava --recover-smelting --check
```

- `--cool-lava` enables `coolLava` on the expedition. While gathering obsidian, the agent can fill a bucket, approach a dry bank and pour water over a shallow lava basin. It checks for downward outlets, unknown or protected cells and nearby players. A candidate in a wall may require a short excavation above the bank. The agent checks the actual line of sight and water spread again before pouring. Recovered water and converted blocks require server observations. Only collected obsidian counts toward the frame.
- `--recover-smelting` enables `recoverSmelting`. The agent can return to a nearby furnace it placed after an interruption. It checks the dimension, the confirmed input and fuel, the remaining batch and the furnace contents. It discards the pending job after 90 seconds or when the evidence no longer matches. The job lasts only for the current client session.

When both `villageSupplies` and `recoverSmelting` are enabled, a traveller without a usable bed can set a carried furnace into the shelter wall. Once the walls and roof are complete, it may cook up to three portions of meat or fish per batch using coal or charcoal. The furnace must be adjacent and recorded as the agent's own. Low health, nearby players, visible enemies or approaching dawn prevent a new batch.

When an adult sheep can complete a set of matching wool, the traveller can make a short detour for it before dusk. After sleeping, a player may wake on top of the mattress. The walker can step off an unoccupied bed onto an adjacent dry floor with headroom. It does not select beds as ordinary walking surfaces.

For a buried gravel deposit, the resource planner looks for a dry upper face and can use a basic pickaxe for the approach. While gathering ore, the agent may expose another nearby face before a long walk back to its furnace. It checks the intervening block, the ore, nearby fluids, falling blocks and threats. When collecting a drop, it compares reachable positions around the item and checks the item again after planning. A pickup requires an inventory change.

## Approaching the End

On long approaches to a known portal, the survey tries to stay near daylight and save tools for the descent. If the roof lies below water, it can look for a dry route from shore. A healthy agent with spare building material and no nearby hostile can open a two-block downward step on a steep final approach. The planner checks each cut, the surrounding cells and the landing separately. A two-block step may require placing a block on the way back. The agent checks all nine portal blocks before stepping off the roof.

The survey checks tool life as well as item counts. It can combine a usable bow and arrows with snowballs for the crystals. Its minimum of 32 usable shots assumes an iron or better sword for later openings. This reserve can run out.

During mining the agent checks the underside of exposed ceiling ore for a clear, reachable face. Overhead sand, gravel and neighbouring fluids can still prevent a cut. The same check applies when the approach ends directly below the vein.

In the End, the bow planner and executor can trace up to 110 ticks of flight to a stationary crystal. The planner checks diagonal launch positions against the collision shapes of iron bars. A clear modelled trajectory can still miss. A tower plan reserves sufficient building material of one type and checks tool durability for dismantling stone. When breath reaches a short support the agent looks for a supported exit before attempting to remove the block underneath.

When retreating from archers, the agent checks for short routes behind cover before committing to a longer exposed run. It checks the lines to the head and torso from the attacker and up to four other nearby shooters. Unknown blocks cannot establish cover. A surveyor carrying armour, wood and iron can try to replace a lost shield away from visible threats. This attempt has a time limit and a retry delay.

With drop recovery, portal survey and spoil management enabled, the return from the Overworld to lost End gear skips detours for loose coal and cobblestone. Meals and weapons remain eligible. In combat at 12 health or less, the ordinary loot policy skips wool, spare pearls and other common debris.

In the End a visible incoming dragon fireball can interrupt a long walk. The agent estimates the closest approach over up to 28 ticks. It looks for five blocks of solid, level ground across the flight path and checks for breath and crystals. It checks the projectile again before starting the sidestep. A moving target, delayed updates or uneven terrain can still prevent an escape.

For melee combat, the agent looks for an observed bedrock rim and checks nearby landings up to two blocks higher. After a meal or a water landing it can draw a durable axe on a clear flank while the dragon is breathing. Attack requests, damage attributed to the player and confirmation of the dragon's death are separate observations.

Below 18 hunger, waiting for passive regeneration can stall the fight. If the dragon has at most 50 health, a grounded player with full iron or stronger armour, a suitable sword and a water bucket may continue from 10 health when no food, bow with arrows, visible crystals or provoked enemies remain. From 6 to under 10 health the limit is 18 dragon health with a sword or 27 with a prepared axe.

Below 6 health the player can draw an axe while the dragon is far away, including during its descent. With a prepared axe and at most 18 dragon health, it may wait on dry end stone 7.5 to 8.25 blocks from the fountain centre. It checks the flight distance or projected breath area before moving to this outer flank. The player can counter only within immediate reach during a head turn. A breath cloud interrupts the attack. The dragon can still hit first and kill the player.

During equipment recovery the agent can split a long supported path across the island into shorter legs. It observes the drops again after each leg. While injured it skips opportunistic detours for pearls and common debris during the fight.

After locating a portal, a healthy, provisioned traveller can search received terrain up to 200 blocks away for a snowfield or a group of cobwebs. Web targets need a complete scan and a margin around observed spawners and unloaded columns. The agent favours a shallow approach and checks the blocks again before digging. With enough feathers and arrows, a well-equipped traveller may approach an isolated, visible spider in daylight for missing string. The normal combat and collection policies still decide whether it gets any string.

Before descending for string, the traveller can collect nearby logs for a table, a bow, arrow shafts and a spare pickaxe. In a dedicated world with automatic structure protection explicitly disabled, it can also take one missing workbench plank from the centre of an overhead mine beam. This requires matching fence posts, a rail below, a dry opening, clear sight, daylight and no nearby threats or players. Protected regions still apply. A beam is a terrain clue and cannot establish ownership. Keep structure protection enabled in shared worlds.

For these supply trips the planner reserves 104 building blocks. It looks for a landing before extending an open bridge over a valley and can still support a short cut under a tunnel roof. A prolonged shelter stop does not make a web target unreachable. Repeated attempts without progress cause a temporary change of target. The inventory policy postpones dropping surplus stacks inside a closed shelter while a free slot remains.

Before a deep descent, the survey estimates how many blocks the tools can break and may gather wood to replace up to two pickaxes. With free space, enough wood and a worn set of stone picks it can craft a spare before making camp. Unexpected caves, water or detours can still exhaust the reserve.

An overhang above the End arrival platform can hide a gap below the island. If no supported climb exists, the agent can check a level corridor for a bridge to observed End stone. It checks headroom, support, available blocks and edit permissions. A tunnel can turn upward early when the remaining tool life approaches the estimated cost of cutting the roof. Slow hand clearance is possible when no drop is required.

When ranged attacks are unavailable, the agent can draw a weapon before the dragon comes within reach. With a plain iron sword in reserve it may prepare a plain stone or better axe for a brief hit on the head. It respects the weapon cooldown. During a small knockback it checks for a shallow landing over a broad solid surface before attempting a hit with the weapon already in hand. These checks cannot guarantee a hit or a safe landing.

Both the approach to the perched head and the ground movement controller check for lingering breath clouds. A shortcut across a cloud can be rejected even if its endpoint is clear. A player already inside a cloud can still follow an escape route.

## What counts as a finish

The standard example requests a round trip through the End. Library callers that omit `returnHome` retain the original dragon-only objective and checkpoint format. A checkpoint belongs to its exact scenario definition. A two-dimension survey cannot verify the [three-dimension campaign](V1-READINESS.md).

1. Connect as a fresh player in Survival in the Overworld. The example records the initial inventory and equipment.
2. Complete each stage through observations. Seeing an active portal or sending an action does not complete dimension travel.
3. Observe a server-confirmed dragon death and damage attributed to this player. Damage proves participation. For a solo claim, keep other players out of the test world.
4. Approach a live `end_portal` block in the End. The client checks headroom, initiates the jump and observes the ascent.
5. The client acknowledges the server's win event and waits for a live, ready player in the Overworld. The final proof must follow the dragon death. A regular respawn, an unrelated dimension change or missing evidence leaves the objective incomplete.

An interrupted or incomplete run exits with a nonzero code. The report includes the last 25 actions, initial state, latest inventory, completed stages, scenario reason and End evidence. Keep the world and server log if a run stalls. Use a new world and report path for each independent trial. The local report alone cannot prove that the server operator never intervened.

Run `node --test test/expedition-return.test.js` for the event sequence, missing proof and cancellation tests. They simulate protocol events and do not establish that the agent can finish a live campaign.

## View progress

In a second terminal, retain the same `MC_REPORT` value:

```powershell
$env:MC_REPORT='data/expedition/report.json'
$env:MC_DASHBOARD_PORT='4181'
npm.cmd run expedition:monitor
```

Open **http://127.0.0.1:4181**. The page shows stage progress, current action, health, position, inventory, recent outcomes and available computation/learning counters. It reads one local report; it does not log in another bot. A stale badge warns when the producer's heartbeat has stopped. The visual agent editor remains available through `npm.cmd run dashboard`.

## Campaign structure

The library profile prepares wood and stone tools, a shield and iron equipment, returns toward its observed starting area to build shelter, obtains portal and combat supplies, visits the Nether, gathers blaze rods/pearls, crafts Eyes of Ender, searches for the stronghold, enters the End and fights the dragon. The live world determines whether each stage can progress.

The current profile includes concrete supply choices and does not prove that every seed, biome, dimension transition or combat encounter is solved. Review and adapt it for your application. Read [planning layers](PLANNING.md), [public API](API.md), [scenario format](SCENARIOS.md) and [quality policy](QUALITY.md).

Detailed QA drivers and personal journals are kept outside public product examples. An application reaching a stage or a planned attack is not sufficient to declare a complete game victory.
