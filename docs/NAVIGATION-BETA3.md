# Ground navigation in Arthas beta3

## Choose a movement style

Agents using OMConnect start in **Natural**. In Agent Center, open **Controls**, choose **Ground movement** and save the settings. The manager stores this preference per agent when a memory directory is configured. **Humanize idle gaze** controls attention between actions independently.

```js
import {createMinecraftAgent} from 'overmindmc';

const agent = createMinecraftAgent({
  name: 'Atlas',
  worldId: 'my-survival-world',
  connection: {
    host: '127.0.0.1',
    port: 25565,
    version: '1.21.1',
    movementStyle: 'natural'
  }
});
try {
  await agent.goTo({x: 10, y: 64, z: 20}, {range: 1, bridge: false});
} finally {
  await agent.close();
}
```

Set `movementStyle` to `'classic'` to use the previous ground cost and heading behavior. Standalone OMConnect accepts the same option in its constructor. The setting affects ground navigation. Swimming, creative flight, combat steering and external adapters use their own controllers.

## How routes change

A* first checks whether an edge is possible. Among legal routes, Natural adds a cost for walking beside unobserved drops or hazards, moving on slow blocks and changing height. An open lane one block away from a cliff can win over a shorter line along the rim. A narrow passage remains available when it is the only way through. These preferences combine with an installed learned cost. Each search has its own bounded terrain cache.

This policy applies to ground travel, mission waypoints and approaches to interaction targets. The optional native backend delegates searches with custom edge costs to the JavaScript planner. Standalone calls to the low-level `planRoute` function retain their existing defaults.

## How movement changes

- **Approach a corner.** The camera starts turning before the body reaches the corner. A small steering offset can follow the bend when both sides of the curve have verified clearance and support. Learned detours and reserved team lanes retain their chosen waypoints.
- **Travel along a ledge.** The agent checks its current and upcoming footing, crouches on exposed ground and looks down toward the path. Long strides on open ground keep the existing sprint and headroom checks. A poorly aligned heading, low health or limited food suppresses sprint jumping.
- **Change height.** The camera previews the rise or looks toward a landing. The verified jump and drop directions still control the feet.
- **Stop.** The controller estimates coasting distance from forward velocity and surface friction. It reduces movement input before the destination. The normal physics loop applies the result.
- **Meet another player.** A newly occupied walking span gets up to 350 ms of waiting. If the obstruction persists, the bounded replanner can choose a detour. The cursor retires passed cells on straight spans.
- **Recover.** A grounded walking stall adds a temporary cost to the blocked approach. Repeated failure on the same cell stops that recovery. The existing limit of four replans applies. Corrections, lost support during a jump and failed edits do not trigger speculative retries.

In **3D vision**, the route status shows the current steering mode. The client also exposes the current aim and requested look point in `navigationDebug.steering` during travel. Actual gaze can differ while rotating or avoiding eye contact.

## Mining

The [Survival planner](ADAPTIVE-AI.md) prepares tools for deep mining, checks side passages below blocked ceilings and remembers recent supported landings. An unreachable workstation or a missing craft output leads to a fresh inventory decision. [Test report](TEST-REPORT.md) covers the verification scope.

## Limits

The ground planner still uses full-block standing cells. A visible slab, ladder or swim route does not automatically create a mixed-mode transition. Steering never assigns the character's position or velocity directly. A server correction invalidates the current route.
