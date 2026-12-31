# Arthas release acceptance

**1.0.0-Arthas-beta4** is a prerelease. The stable milestone remains open.

## Acceptance criteria

| Area | Required evidence |
| --- | --- |
| Autonomous campaign | Empty inventory and equipment in Survival; observed progression through Overworld, Nether and End; confirmed dragon death and the agent's own correlated damage |
| Fixed build | Final acceptance evaluates an identified build; diagnostic code changes and restarts remain disclosed development activity |
| Intervention accounting | Item grants, teleports, external assistance, deaths and recovery are recorded for review |
| Navigation | Dynamic terrain, protected edits, unknown chunks, bounded searches and route handoff are covered by contract regressions and relevant gameplay |
| Combat | Observed damage, projectile behavior, shield timing, cancellation and recovery are distinguished from sent attack packets |
| Packaging | Matching core/client versions; public imports, types, documentation links and clean consumer installation pass |
| Supported versions | Native gameplay support is stated separately from transport/catalog availability and experimental profiles |
| Public structure | Reusable APIs, current guides, examples and API tests; personal gameplay drivers and journals remain local |

## Current engineering work

The current build adds first-person vision, bounded model advice, route lookahead, stratified experience replay, survival recovery and an explicit [42-release Java test matrix](VERSIONS.md). Local trials exercise empty-inventory progression and a separate End combat fixture. The latter starts with supplied gear and direct access to the End. Its outcome cannot satisfy the full campaign requirement.

The local campaign journal records build fingerprints, inventory and equipment at spawn, server evidence, deaths and resumes. A run that changes builds or receives assistance is diagnostic. Only a verified end-to-end run on a fixed build can close the campaign gate. Review the evidence and rerun package and CI checks before applying the stable version.

[Planning architecture](PLANNING.md) · [Application example](FULL-EXPEDITION.md) · [Quality policy and contributor checks](QUALITY.md).
