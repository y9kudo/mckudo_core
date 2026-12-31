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

`examples/expedition.js` is an application example, not a second implementation of the agent's intelligence. It requires an empty inventory/equipment and rejects Creative mode. Decisions and crafting dependencies live in the libraries. Press Ctrl+C to stop it. This minimal example does not restore scenario memory or respawn after death; applications can implement recovery using the controller's `exportMemory()` and `checkpoint` option.

## Optional survey for an already active End portal

The standard example uses the Nether and Eyes of Ender. The optional survey searches loaded terrain for an already active 3 by 3 End portal. It has no seed or destination coordinates and cannot activate an incomplete frame. Most worlds will not have a suitable portal along the route. The survey may never finish.

Inspect both variants offline from the SDK checkout.

```sh
node examples/expedition.js --active-portal --check
node examples/expedition.js --active-portal --visit-nether --check
```

The first variant omits the Nether. The second adds a compact Nether portal, a visit to gather eight netherrack and two quartz, and a return to the Overworld before searching. Both variants end at the dragon objective. In an application, pass the same scenario and options to the controller on each resume.

```js
import {activePortalExpeditionScenario, createEndExpedition} from 'overmindmc'

const scenario = activePortalExpeditionScenario({visitNether: true, returnHome: false})
const expedition = createEndExpedition({
  client, worldId, scenario, portalSurvey: true, villageSupplies: true
})
```

With `portalSurvey: true`, the controller enables `villageSupplies` by default. This can collect food, prepare ammunition, place temporary shelter or a work block and spend supplies on observed fletcher offers. Set `villageSupplies: false` to opt out. Use an account and world where these actions are permitted.

The separate `--local-world` switch is for a dedicated, fresh loopback world. It disables the client's automatic structure protection, permits spending the last durability point of basic pickaxes, enables village supplies and allows dropping surplus mining material. During a survey, extra snowballs above the reserve can also be dropped. Save the world first. Removing `--check` starts live play.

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
