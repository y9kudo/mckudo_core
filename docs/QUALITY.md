# Quality and release policy

OvermindMC is a library and independent Minecraft client. Public source contains reusable APIs, examples, unit/contract tests and CI configuration. Personal game trials, race drivers, temporary diagnostics and session journals belong in ignored local QA workspaces.

## Checks for contributors

```powershell
npm.cmd ci
npm.cmd run check
npm.cmd run test:types
npm.cmd run check:english
npm.cmd run release:check
npm.cmd run test:package
```

CI covers Linux/Windows on Node.js 22/24. Linux additionally builds and requires the optional C kernel. Package checks install archives into a separate consumer, resolve public imports, validate versions and links, and reject runtime/private paths. Offline consumer checks require a populated npm cache.

Tests verify contracts and regressions; their count alone is not a gameplay success metric. Protocol availability, observed gameplay support and successful autonomous objectives are distinct claims.

## Local operational data

Keep worlds, credentials, texture archives, player traces, training checkpoints and detailed reports under ignored runtime paths. The local expedition monitor reads one configured report and exposes a bounded summary on loopback. It does not connect another Minecraft account or expose a file browser.

Before sharing a bug report, describe the exact version, objective, expected result and minimal observed failure. Share a small sanitized reproducer rather than an entire world or player journal.

## Stable releases and campaign verification

Starting with Arthas 1.0.0, Stable identifies the SDK and client release channel. Publish from main after the package and CI checks pass. Release notes must disclose the status of the autonomous Survival campaign. At 1.0.0 the complete run remains unfinished.

A complete campaign requires a single autonomous Survival run on a fixed build from empty inventory and equipment through the Overworld, Nether and End. Verify the dragon death on the server and correlate it with the agent's damage. Record deaths and recovery. Disclose item grants, teleports, diagnostic restarts and other assistance. Assisted runs, prepared fights and simulations cannot establish a complete autonomous run.

Keep the evidence local for review. Summarize the scope and limitations publicly without publishing personal journals. See the [campaign criteria](V1-READINESS.md).
