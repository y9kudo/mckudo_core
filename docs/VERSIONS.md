# Minecraft Java releases

Arthas beta4 was exercised against **42 vanilla releases from 1.16 through 26.4.1**. This is the set of stable Java Edition releases in that interval in the [Mojang version manifest](https://piston-meta.mojang.com/mc/game/version_manifest_v2.json) on December 31, 2026. The [per-release results](java-compatibility.json) include release IDs, protocol numbers, server SHA-1 values, routes and recipe sources.

| Server release | High-level connection | Local Survival trials |
| --- | --- | --- |
| 1.16 through 1.20.6, all 23 releases | Local ViaProxy 3.5.1 | 23 basic and 23 crafting passes |
| 1.21 and 1.21.1 | Direct OMConnect | 2 basic and 2 crafting passes |
| 1.21.2 through 1.21.11 | Local ViaProxy 3.5.1 | 10 basic and 10 crafting passes |
| 26.1 through 26.4.1 | Local ViaProxy 3.5.1 | 7 basic and 7 crafting passes |

The SDK checks an explicit backend release ID. A translated connection uses a 1.21.1 client socket on loopback. Start the [ViaProxy CLI](https://github.com/ViaVersion/ViaProxy/releases/tag/v3.5.1) yourself for that route. The SDK never installs or starts a proxy. For the tested configuration, use a private offline world bound to 127.0.0.1. Keep the server and proxy off public network interfaces. Microsoft authentication and Realms require a suitable direct profile.

## Connect an agent

```js
import {createMinecraftAgent} from 'overmindmc';
import {
  JAVA_RELEASES, versionSupport, localJavaServerProperties, viaProxyArgs
} from 'overmindmc/connect';

const connection = {
  host: '127.0.0.1', port: 25565, username: 'Atlas', auth: 'offline',
  version: '1.16.5', viaProxy: {port: 25568}
};
console.log(JAVA_RELEASES, versionSupport(connection.version).verifiedRoute);
console.log(localJavaServerProperties(connection));
console.log(viaProxyArgs(connection));

const agent = createMinecraftAgent({connection, worldId: 'lab-1.16.5'});
await agent.connect();
try {
  console.log(agent.see().summary);
} finally {
  await agent.close();
}
```

Use the server version for `version` and its real port for `port`. Omit `viaProxy` on the two direct releases. For 26.4.1 set `network-compression-threshold=-1` on the loopback backend before starting it. The helper above returns the relevant server properties. Unknown releases, snapshots, Bedrock Edition and modded protocol extensions are outside this matrix.

## Reproduce both checks

Choose a disposable world on the exact server version. Use the matching Java runtime and the server software under its own terms. The trials used offline Survival, peaceful difficulty, normal inventory rules and two fresh worlds per version. The script first checks the actual backend protocol and edits blocks only after the disposable-world flag.

1. Start a grass superflat world on 127.0.0.1 port 25565.
2. For a translated route, run the proxy in a separate directory with `java -jar ViaProxy.jar cli --bind-address 127.0.0.1:25568 --backend-address 127.0.0.1:25565`. Use the actual filename of the downloaded JAR.
3. From the SDK checkout run the basic check. It logs in, waits for chunks, walks, confirms ground contact, mines a block, collects the drop, places it and verifies the connection. The client also looks down and checks the first-person center label against the server block, the measured depth and a PNG header.
4. Start another fresh world for the crafting check. The older releases through 1.18.2 used normal terrain with seed 1 and the `--forest` flag. For later releases use a superflat world with an oak log surface and omit `--forest`. The bot harvests a log, makes planks, crafts and places a crafting table and verifies inventory changes.

```sh
node examples/java-release-smoke.js 1.16.5 25565 25568 --args
node examples/java-release-smoke.js 1.16.5 25565 25568 --disposable-world
node examples/java-release-smoke.js 1.16.5 25565 25568 --disposable-world --craft --forest
```

## Scope of the evidence

The first pair of runs passed on all releases. A repeat of the crafting test timed out waiting for a log pickup on 1.16.2. The forest test now plans a reachable position next to the trunk before digging. All eleven forest releases passed the revised test, including two passes on 1.16.2. The [run history](java-compatibility.json) retains the timeout. Across these runs, 179 of 180 checks passed.

Both tests passed on all 42 releases. They cover a specific set of actions on local servers. Combat, every recipe, arbitrary inventories, custom data packs, long-distance navigation, multiplayer authentication and complete campaigns need their own trials. The bridge can substitute blocks and items. Earlier servers can use the recipe book to populate the crafting grid. Servers from 1.21.2 onward may supply only recipe displays, so the bridge can use a vanilla catalog for planning and checks the actual server result.

`versionSupport(version).liveTested` describes direct gameplay tests. `verifiedRoute` includes the explicit translated route. See the [version API](VERSION-API.md) for lower-level codec discovery and custom profiles.
