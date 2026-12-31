# Arthas beta4 measurements

Use Node.js 24 from a checkout with the locked dependencies installed. The two scripts below are deterministic offline probes. Their scores describe the fixtures. They do not estimate the chance that a bot will finish a Survival world.

```sh
node scripts/route-fixtures.js
node scripts/replay-benchmark.js
```

## Search work

The baseline is the SDK at `f1db4291`. To reproduce the comparison, run the same scripts in separate checkouts of that revision and beta4, copying the two scripts into the earlier checkout. Both use the same terrain functions, goals and budgets. Counts refer to search nodes visited. The cost includes only the planner's configured movement and edit costs.

| Fixture | Baseline nodes | Beta4 nodes | Result |
| --- | ---: | ---: | --- |
| Oblique 88 × 41 | 252 | 89 | Both cost 104.983 |
| Oblique, 140-node limit | 140 | 89 | Only beta4 reaches the goal |
| Forest | 456 | 426 | Both cost 54.899 |
| Hills | 263 | 65 | Both cost 75.098 |
| Four jumps | 5 | 5 | Both cost 5.2 |
| Dogleg | 435 | 384 | Both cost 43.556 |
| Tunnel, 1,400-node limit | 1,400 | 1,400 | Beta4 reaches the goal with 12 edits and 8 walking steps when adaptive search is enabled |
| Unloaded boundary | 800 | 800 | Both stop at the same partial cost. Beta4 reads 3,649 cells versus 3,319 for the baseline |

On equal scores, A* prefers a smaller remaining estimate, then insertion order. Adaptive search may return a feasible higher-cost path when the normal search would run out of budget. Check `budgetFallback` and `partial` separately. An optional non-editing preview starts near the end of a partial walk. It can be consumed once, only while the start, relevant terrain, player state, corrections and policy remain compatible. The executor rechecks the route as it moves.

These are comparisons against an earlier OvermindMC build. [Baritone's published feature list](https://github.com/cabaletta/baritone/blob/master/FEATURES.md) informed the navigation goals. No claim of performance parity is made.

## Retaining rare outcomes

The replay probe records 24 failed drops and digs, 96 ordinary successful walks and crafts, then another 512 routine successes. It measures the estimated failure probability for the same difficult action. Finally, 64 verified successes on those difficult actions test whether the model can revise its prediction.

| Prediction | Baseline after routine work | Beta4 after routine work | Beta4 after recovery |
| --- | ---: | ---: | ---: |
| Drop | 0.93433 | 0.99829 | 0.00628 |
| Dig | 0.98740 | 0.99787 | 0.00709 |

Both revisions used 11,712 navigation updates and 8,982 planning updates. The model retains stronger evidence of rare failures on this sequence and then adapts after successful experience. Higher confidence on a training fixture alone does not establish improved generalization.

## Local gameplay

Two development campaigns on vanilla Java 1.21.1 started with empty inventories on normal difficulty. Each crafted a diamond pickaxe, mined ten obsidian, built and ignited a compact frame, gathered food and armor and earned *We Need to Go Deeper*. The first included a shelter. The second used a route that omitted the shelter. These trials used a custom provisioning order and client restarts during development. They are evidence for the individual milestones and do not meet the single-build campaign requirement.

The pathfinder allows an agent already standing in a confirmed Nether portal to step out onto observed ground. The opening remains excluded from ordinary routes. Walking across soul sand accounts for its lower collision surface while placement and bridge checks continue to require full supports.

When the agent leaves a portal to gather supplies, the scenario can follow bounded walking segments back to its entrance. The final approach checks the portal block and its sill again. Excavation on this return path is limited to the protected fallback for a confirmed build site, after ordinary walking is blocked. A remembered position alone cannot trigger excavation or portal entry.

The [Java release matrix](VERSIONS.md) covers disposable loopback servers. A separate End fixture used vanilla 1.21.1, normal difficulty and Survival mode. The bot received enchanted diamond armor, a Power V and Infinity bow, a Sharpness V diamond sword, a diamond pickaxe, a shield, food, arrows, building blocks, a water bucket, four pearls and an End entrance. The fixture did not apply damage to the dragon or direct the bot's movement or attacks.

Two separate worlds produced server-confirmed victories. Each run used a single development build, with no death or restart. In both worlds, the server recorded one Ender Dragon kill and the Free the End advancement. The SDK correlated the agent's damage with the dragon's death status.

| Encounter | Elapsed | Bow uses | Confirmed own damage events | Engine SHA-256 |
| --- | ---: | ---: | ---: | --- |
| First victory | 781 s | 91 | 43 | `5adfd2c08d758c935fc6c2041f4ba9fdc4f0e9b7a682478967f354ccc9f3829a` |
| Repeat victory | 1,113 s | 78 | 44 | `14006b123c557ba7a0d4cdbedea940145c3e3e3785dd6d186aa45f55f41c357e` |

These are successful encounters after earlier development failures. They do not establish a win rate. The engine fingerprint uses the sorted, LF-normalized JavaScript source files from the SDK and client at the start of each run. Both tests began with equipment and a prepared entrance, leaving the [empty-inventory campaign gate](V1-READINESS.md) open.

A separate vanilla Survival test supplied **ten obsidian, four cobblestone and a flint and steel**. The agent started on uneven terrain, selected an observed site, placed all fourteen blocks, ignited the portal and jumped over the raised sill. The server recorded *We Need to Go Deeper*. All 19 actions succeeded with zero deaths or corrections on one build (`35c15b442fa2be705e5ff49f37373249609f5ed6724cd65a18c047af06b519b8`). This verifies construction and travel independently of gathering the materials.

## Expedition controls

Pass `manageSpoil: true` to `createEndExpedition` only for a dedicated agent permitted to set down surplus mining material. It defaults to false. It checks the stack, slot, quantity, reserve and server-confirmed inventory change. It avoids named or modified stacks, equipment and ores. Surplus can still be collected by others or despawn.

Use `fullExpeditionScenario({compactPortal: true})` to request ten obsidian blocks and four cobblestone corners. The full fourteen-obsidian frame remains the default. The bot needs safe ground, a clear opening, reachable faces and a flint and steel. The server must activate the portal before the travel objective can complete.

Set `finishBasicPickaxes: true` on a dedicated OMConnect client to spend the final durability point of an ordinary wooden or stone pickaxe on a suitable mining action. It defaults to false. This can break the tool and free its slot. Iron, diamond, netherite, named, enchanted and otherwise customized tools retain the usual reserve. This control is separate from setting down surplus blocks.

The optional `recoverDrops: true` expedition setting remembers up to two recent death sites. A second death on the way back no longer overwrites the older location. After a normal respawn it attempts to walk back within the same dimension, with no edits, for up to 275 seconds and 192 blocks. Use it in a dedicated world where the bot may collect nearby drops. An observed drop does not prove ownership. Store `expedition.deathMemory()` with the same world's checkpoint and supply it as `deathMemory` on resume. This setting does not request a respawn, teleport, restore items or change server rules.

A shelter checkpoint stores its original site and wood type. The site selector checks that the exterior doorstep has a floor and room for the builder. Set `repairEntrance: true` on a `shelter` step only if the agent may level exposed dirt or grass blocks and fill a missing doorstep with dirt or cobblestone. This option defaults to false. Normal edit protections still apply.

The planner approaches a distant furnace before starting a smelting batch. It can return toward observed trees when surface resources are needed, look for food near a distant herd during a shortage, and work on arrows in batches of up to sixteen. Surplus gravel can be placed again on solid ground for another chance of flint. Only observed inventory changes count toward the target.
