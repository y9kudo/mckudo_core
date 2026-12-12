# Adaptive planning and recovery

Arthas combines a bounded symbolic search, per-action ranking and a Survival policy. The expedition uses the Survival policy for its resource stages. Symbolic operators remain available for applications that define their own goals.

## Planning

A negative inventory delta implies a stock requirement. Backward slicing keeps the producers even if the operator author omitted the corresponding guard. Costs and depth have separate budgets. For identical facts, a path is redundant only when a known path is at least as cheap and no deeper. The planner snapshot reports the number of dominated candidates.

Plan repair compares the total cost of new actions and the retained suffix. It verifies the full sequence from the latest observation. The search stops at its configured node and depth limits. A feasible repair can still be suboptimal when the budget is exhausted.

## Adapting after a failure

A failed action can immediately yield to a peer of equal priority. The temporary penalty depends on the action, region, inventory, dimension and coarse health and food levels. It fades over 30 seconds. A verified success clears the streak. Hard priorities, emergency order and blocked actions remain authoritative. Unverified positive outcomes and transient obstacles do not train this preference.

Resource selection compares visible candidates within reach across a class such as `#logs`. It considers current block safety, claims and failed approaches. A nearby terrain change can reopen a failed target. When mining is enabled and no nearby ore face is visible, the bot can clear one observed terrain block in the way. It checks support and hazards before digging, then scans again. Dimension changes reset local failure state. If an explicit objective has no action, up to seven further objectives can be considered on the same tick. The snapshot lists deferred objectives and their reasons. Pending route searches, resource claims and staircase steps keep their turn.

## Evidence and limits

A recipe needs the requested inventory gain. A placement must match the requested block and observed properties. Negative goals need evidence, while a known true alternative can settle a disjunction. An adapter that contradicts a matching expected fact vetoes success.

Run `node --test test/adaptive-ai.test.js` for deterministic regression cases. These measure specific decisions. They cannot establish general intelligence or the chance of beating the game. Use [the expedition](FULL-EXPEDITION.md) for a separate live trial.
