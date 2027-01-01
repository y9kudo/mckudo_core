# OvermindMC test report

## Player co-op

On 1 January 2027 two independent OMConnect clients joined an isolated local Java 1.21.1 Survival server. One acted as the player and issued ordinary chat messages. Arthas followed, stayed behind on request, resumed moving, dug two blocks of dirt and stepped out of the hole to pass them over. The partner's inventory increased by two. The partner returned one block. Arthas observed his own pickup and inventory increase before replying. Both clients ended with one block and the expedition checkpoint remained unchanged.

A separate three-client run covered a moving partner, six waypoints, an unrelated player's commands, a pause and the partner disconnecting. No command from the third client took control. During the flat-ground trial with live steering, distances at the six stops were 4.1, 4.0, 5.8, 3.7, 5.1 and 2.9 blocks. These measurements describe a local route. Terrain, server latency and visibility affect the following distance.

Run the offline companion tests with `node --test test/arthas-companion.test.js test/arthas-coop-expedition.test.js test/arthas-dialogue.test.js packages/omconnect/test/follow-player.test.js packages/omconnect/test/handoff.test.js`.

## Empty-inventory dragon victory

On 1 January 2027 a development build of Arthas killed the Ender Dragon in a fresh local Java 1.21.1 Survival world on Easy. One player started in the Overworld without items or armour. The agent chose its actions, gathered supplies, found the portal in loaded chunks, entered the End and retrieved its equipment after deaths. The server recorded one dragon kill and awarded Free the End. The last hit was a stone axe strike. The agent survived with 4.26 health.

The test used a [published seed with a naturally active portal](https://www.reddit.com/r/minecraftseeds/comments/1kd5cxs/). The server received the seed. The agent received neither the seed nor a waypoint to the stronghold. The playthrough used no item grants or teleports. The objective ended at the dragon kill.

| Observation | Result |
| --- | --- |
| Time from the first client start to confirmed death | 4 h 05 min 02.485 s including interruptions |
| Client actions and corresponding results | 7,898 each |
| Server launches, player identities and client sessions | 1 launch, 1 identity, 24 sessions |
| Deaths and respawns | 13 each |
| Damage events attributed to the player against the dragon | 32 across sessions, including 21 direct hits |
| Release assessment | Blocked pending one continuous run on a fixed build through all three dimensions |

The server kept the same world throughout 23 development restarts. The route bypassed the Nether, blaze rods and crafting Eyes of Ender. Separate Nether trials do not fill that gap. The result establishes one development victory. Repeatability on arbitrary seeds, the unmodified release archive and the latest source snapshot remains unmeasured.

## Arthas Stable 1.0.0

At release, the full autonomous Survival campaign was incomplete. The following observations come from separate development runs on local Java 1.21.1 servers. The builds changed during development. These results do not represent a single playthrough of the release archive.

| Trial | Observed result | Limits |
| --- | --- | --- |
| Survival progression | Starting from empty inventories, agents gathered resources, crafted equipment, built portals and reached the Nether. One run recorded A Terrible Fortress. | Engineering sessions included restarts and changes to the plan. The route through blaze rods and Eyes of Ender remains unfinished. |
| End combat with a bow | In one additional encounter, the server recorded one Ender Dragon kill and the Free the End advancement. The agent recorded 67 correlated hits. | Supplied equipment, prepared End entrance and a client restart. |
| End combat with snowballs | The agent destroyed all ten crystals in one trial. | Equipment and access were supplied. The trial stopped while the dragon was alive. |

Offline tests cover terrain, portal observation, night shelter, trading, aiming and evidence handling. These checks cannot prove a live victory. The [42-version connection matrix](VERSIONS.md) records beta4 testing. It was not repeated on the 1.0.0 binaries. See [campaign criteria](V1-READINESS.md).

## Arthas beta4

The [beta4 measurements](ARTHAS-BETA4.md) cover navigation, experience replay, two isolated End victories and the remaining campaign requirement. [Java compatibility](VERSIONS.md) documents the two local Survival checks per release and their limits. The advisor tests use controlled responses for OpenAI, Anthropic and local service formats. Cloud-based reasoning quality and latency were not measured.

## Arthas beta3

The local Windows run used Node.js 24.19.0. All **858 tests passed**, with zero failures, cancellations or skips. The TypeScript consumer checks, example configuration validation and offline navigation benchmark also passed.

Both beta3 archives passed the release checks and the consumer assertions in a separate project. The offline npm cache lacked the Three.js registry entry, so the local install supplied a tarball repacked from the installed three@0.186.1 dependency. The standard registry install runs in GitHub Actions.

| Area | Observed behavior |
| --- | --- |
| Route selection | On the ten-block cliff fixture the natural planner moves inland and the classic planner stays on the rim. The shortcut check preserves the detour. |
| Look and steering | The view leads a turn, the ground target stays inside a checked corridor, and the camera anticipates a rise or drop. |
| Momentum | Higher forward speed initiates braking sooner. Facing away from the travel direction prevents sprint jumping. |
| Footing | Simulated physics crosses a one-block-wide ridge crouched, with no sprint or jump, and releases crouch at the destination. |
| Dynamic obstacles | A passing player clears the lane during a short wait. Closing a door behind the agent does not restart the route. An initially ungrounded contact sample is reconciled before replanning. |
| Mining | Recovery scenarios cover blocked ceilings, lateral clearance, replanning after a hazard appears, unusable landings, spare tools and unchanged crafting outcomes. |
| Progress | Grounded levels count once in each direction per stage and dimension. Repeated loops cannot keep the campaign timer alive indefinitely. |

The offline benchmark completed eight concurrent planners. A changed obstacle invalidated one cached plan and required a second search. The regional cost update expanded two nodes after the initial 1,001-node search. These are planning measurements. They do not measure connection latency, server corrections or time spent walking in a live world.

### Reproduce

From the repository root, install the locked dependencies and run the checks.

```powershell
npm.cmd ci --ignore-scripts
npm.cmd run check
npm.cmd run test:types
npm.cmd run check:english
npm.cmd run benchmark:navigation
npm.cmd run release:check
npm.cmd run test:package
```

The package check installs both installation archives in a separate consumer. Use `npm.cmd run test:package -- --offline` with a populated npm cache. For a focused run use the following command.

```powershell
node --test packages/omconnect/test/navigation-beta3.test.js packages/omconnect/test/navigation-resilience.test.js test/navigation-settings.test.js test/mining-recovery.test.js test/campaign-journal.test.js
```

### Scope

The movement tests exercise the local controller and deterministic world fixtures. No live Minecraft run was performed for this beta3 report. Protocol codec coverage does not establish gameplay support on every Minecraft version. A fresh autonomous Survival campaign and an independently confirmed Ender Dragon victory remain separate acceptance criteria.

[GitHub Actions runs](https://github.com/y9kudo/mckudo_core/actions/workflows/ci.yml) show the status of each platform and release job. The [quality policy](QUALITY.md) describes the distinction between local tests and gameplay evidence.

## Earlier releases

The beta1 README reported 623 passing local tests. Its original evidence is preserved at the beta1 revision.

- [Beta1 validation and navigation](https://github.com/y9kudo/mckudo_core/blob/7b81a6294d664110f9ce2cfa1f312e0c811a8a17/docs/results/arthas-beta1-validation-2026-10-15.md)
- [Beta1 tracking follow-up](https://github.com/y9kudo/mckudo_core/blob/7b81a6294d664110f9ce2cfa1f312e0c811a8a17/docs/results/arthas-beta1-pvp-tracking-2026-10-15.md)
- [Beta1 elevated-resource trial](https://github.com/y9kudo/mckudo_core/blob/7b81a6294d664110f9ce2cfa1f312e0c811a8a17/docs/results/sky-diamond-2026-10-15.md)
- [Beta2 development measurements](releases/1.0.0-Arthas-beta2.md)
