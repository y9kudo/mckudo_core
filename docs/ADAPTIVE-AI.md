# Adaptive planning and recovery

Arthas combines a bounded symbolic search, per-action ranking and a Survival policy. The expedition uses the Survival policy for its resource stages. Symbolic operators remain available for applications that define their own goals.

## Planning

A negative inventory delta implies a stock requirement. Backward slicing keeps the producers even if the operator author omitted the corresponding guard. Costs and depth have separate budgets. For identical facts, a path is redundant only when a known path is at least as cheap and no deeper. The planner snapshot reports the number of dominated candidates.

Plan repair compares the total cost of new actions and the retained suffix. It verifies the full sequence from the latest observation. The search stops at its configured node and depth limits. A feasible repair can still be suboptimal when the budget is exhausted.

## Adapting after a failure

A failed action can immediately yield to a peer of equal priority. The temporary penalty depends on the action, region, inventory, dimension and coarse health and food levels. It fades over 30 seconds. A verified success clears the streak. Hard priorities, emergency order and blocked actions remain authoritative. Unverified positive outcomes and transient obstacles do not train this preference.

Resource selection compares visible candidates within reach across a class such as `#logs`. It considers current block safety, claims and failed approaches. A nearby terrain change can reopen a failed target. When mining is enabled and no nearby ore face is visible, the bot can clear one observed terrain block in the way. It checks support and hazards before digging, then scans again. Dimension changes reset local failure state. If an explicit objective has no action, up to seven further objectives can be considered on the same tick. The snapshot lists deferred objectives and their reasons. Pending route searches, resource claims and staircase steps keep their turn.

## Mining and returning to the surface

Before a planned descent of at least 12 blocks, Survival looks for two usable stone-tier or better pickaxes. A pickaxe with fewer than 16 uses left does not count toward this reserve. The planner uses carried supplies, nearby stone and visible wood to prepare a spare. It normally builds a stone pickaxe for shaft work and keeps the higher tier for ore. With no local supplies, one sound pickaxe can still proceed. A nearly broken last pickaxe pauses the descent. A directly accessible ore face can be mined without starting this preparation.

When a ceiling prevents a jump, the local ascent planner looks up to three horizontal steps away for a supported climb. It checks the entire proposed passage and emits one action per observation. For bypasses of the same length it compares estimated break times with the available tools. Opening ordinary terrain can proceed without a drop. Harvesting the requested resource still needs a suitable tool and inventory evidence.

The planner keeps up to 256 observed landings. At a dead end it checks the newest nearby landing for solid support, foot and head space and other players. The landing can be level with or below the agent. A fresh route still has to reach it. A changed world can reopen an approach that failed earlier.

Crafting stops after two persistent failures with unchanged conditions, or after a reported success without an observed gain. Replenishing ingredients, freeing a full inventory, changing the available station or observing the output permits a fresh decision. Cancellations and temporary obstacles do not consume this retry budget.

The campaign journal records grounded Y levels once per direction within each stage and dimension. A return climb can therefore reset the idle timer after a descent. Repeated movement between the same levels cannot keep resetting it. Position alone cannot complete a goal.

Run `node --test test/mining-recovery.test.js test/mission-navigation.test.js test/campaign-journal.test.js` for the deterministic mining and recovery scenarios.

## Evidence and limits

A recipe needs the requested inventory gain. A placement must match the requested block and observed properties. Negative goals need evidence, while a known true alternative can settle a disjunction. An adapter that contradicts a matching expected fact vetoes success.

Run `node --test test/adaptive-ai.test.js` for deterministic regression cases. These measure specific decisions. They cannot establish general intelligence or the chance of beating the game. Use [the expedition](FULL-EXPEDITION.md) for a separate live trial.
