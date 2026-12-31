# OMConnect

**Independent Minecraft Java client · Arthas Stable · `1.0.0` · Created by y9kudo · MIT.**

The full autonomous Survival campaign from an empty inventory remains incomplete. See the [SDK test report](https://github.com/y9kudo/mckudo_core/blob/v1.0.0/docs/TEST-REPORT.md) for the limits of the gameplay results.

Ground navigation uses `movementStyle: 'natural'` by default. Choose `'classic'` for the previous steering behavior. Build its independent installation archive with `npm.cmd pack --ignore-scripts` from this directory. Existing client APIs remain available; the new navigation APIs are additive.

OMConnect connects agents to Java servers, records authoritative world/inventory observations and executes actions through ordinary protocol packets. It includes collision/medium physics, containers, equipment, protection and player tracking. It does not import Mineflayer or the OvermindMC planning kernel.

OMVectorize supplies ground routes, swimming, body clearance and elytra trajectory calculations. OvermindMC can use the client as its execution layer, or your application can use OMConnect independently.

## Install a local build

Use Node.js 24. Build `omconnect-1.0.0.tgz`, copy it to your application's folder and run:

```powershell
npm.cmd install .\omconnect-1.0.0.tgz
```

Installation resolves dependencies through npm. Publication of this development build is separate from building the archive; the package is not published to the npm registry.

Add `"type": "module"` to your application's `package.json`.

```js
import { createOMConnect } from 'omconnect';

const client = createOMConnect({
  host: '127.0.0.1', port: 25565,
  username: 'Atlas', version: '1.21.1', auth: 'offline'
});

try {
  await client.connect();
  console.log(client.observe());
  await client.execute({ skill: 'gather', args: { block: '#logs', count: 1 } });
} finally {
  client.close();
}
```

This gathers a reachable member of the observed logs class. It is not an autonomous survival planner. Actions can fail because terrain is unknown, a region is protected, an item is unavailable or the server does not confirm a transaction.

## Versions and authentication

Java 1.21 and 1.21.1 support direct gameplay. A local ViaProxy 3.5.1 listener was used for 40 additional Java releases from 1.16 to 26.4.1. All 42 passed separate local movement and crafting trials. These checks cover offline Survival on disposable servers. See the [release matrix](https://github.com/y9kudo/mckudo_core/blob/main/docs/VERSIONS.md).

```js
import {resolveJavaRoute, viaProxyArgs, localJavaServerProperties} from 'omconnect';

const target = {host:'127.0.0.1', port:25565, version:'1.16.5', auth:'offline', viaProxy:{port:25568}};
console.log(resolveJavaRoute(target), localJavaServerProperties(target));
console.log(viaProxyArgs(target));
```

The proxy is a separately installed process. The SDK only prepares arguments and connects to the specified local listener. For a 26.4.1 backend set `network-compression-threshold=-1` on the private test server. Keep both ports on loopback.

```js
import { createVersionAPI, versionSupport } from 'omconnect';
console.log(versionSupport('1.16.5'));
const api = createVersionAPI('1.16.5');
console.log(api.capabilities());
```

Registered version profiles can provide alternate registries, transports, chunk decoders and packet adapters. An unknown profile is rejected before gameplay rather than silently using another version.

Offline authentication requires a server that permits it. Microsoft authentication uses a device-code flow and a Minecraft-owning account. The authentication cache is local and must not be published. [Authentication](docs/AUTHENTICATION.md).

## Actions and observations

The public client includes navigation, gathering and mining, crafting, smelting, equipment, storage inspection/transfers, signs, combat, portals and flight helpers. Server updates confirm inventory and block changes; sending a click is not proof of success. [API](docs/API.md) · [Crafting and movement](docs/CRAFTING-MOVEMENT.md) · [Action failures](docs/ACTION-FAILURES.md).

Regions and observed building evidence restrict excavation. A bounded section index shares voxel reads between resource selectors and invalidates edited chunks. Smooth route heading remains stable on descents. [Protection](docs/PROTECTION.md) · [Physics](docs/PHYSICS.md) · [Vectorize](docs/VECTORIZE.md).

Ground routes include supported jumps/descents and verified bridges. Unknown chunks are never treated as air. Flight and portal actions require the relevant observed equipment, geometry and confirmations. [Flight and storage](docs/FLIGHT-AND-STORAGE.md) · [Fall rescue](docs/FALL-RESCUE.md) · [Dragon combat](docs/DRAGON-COMBAT.md).

[Project test report](https://github.com/y9kudo/mckudo_core/blob/main/docs/TEST-REPORT.md) · [License](LICENSE) · [Changelog](CHANGELOG.md).
