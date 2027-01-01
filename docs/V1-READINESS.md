# Arthas 1.0.0 release and campaign status

**Arthas 1.0.0 is the Stable SDK release. The full autonomous Survival campaign remains incomplete.**

Earlier previews tied the Stable label to a complete playthrough. For 1.0.0 the maintainer separated software release readiness from gameplay verification. The campaign still requires evidence from one continuous run. Results from different worlds cannot be combined to satisfy it.

## Campaign verification

| Area | Required evidence |
| --- | --- |
| Autonomous campaign | Empty inventory and equipment in Survival; observed progression through Overworld, Nether and End; confirmed dragon death and the agent's own correlated damage |
| Fixed build | Final acceptance evaluates an identified build; diagnostic code changes and restarts remain disclosed development activity |
| Intervention accounting | Item grants, teleports, external assistance, deaths and recovery are recorded for review |

## Software release checks

| Area | Required evidence |
| --- | --- |
| Navigation | Dynamic terrain, protected edits, unknown chunks, bounded searches and route handoff are covered by contract regressions and relevant gameplay |
| Combat | Observed damage, projectile behavior, shield timing, cancellation and recovery are distinguished from sent attack packets |
| Packaging | Matching core/client versions; public imports, types, documentation links and clean consumer installation pass |
| Supported versions | Native gameplay support is stated separately from transport/catalog availability and experimental profiles |
| Public structure | Reusable APIs, current guides, examples and API tests; personal gameplay drivers and journals remain local |

## Current engineering work

The current build adds first-person vision, bounded model advice, route lookahead, stratified experience replay, survival recovery and an explicit [42-release Java test matrix](VERSIONS.md). A [development campaign](TEST-REPORT.md#empty-inventory-dragon-victory) now links an empty start, autonomous resource gathering and a server-confirmed dragon kill in the same Survival world. It used a naturally active End portal and multiple client builds. The existing checks still require a continuous run through all three dimensions.

The local campaign journal records build fingerprints, inventory and equipment at spawn, server evidence, deaths and resumes. A run that changes builds or receives assistance is diagnostic. Only a reviewed end-to-end run on a fixed build can establish campaign completion. See [test results](TEST-REPORT.md) and [release notes](releases/1.0.0.md).

[Planning architecture](PLANNING.md) · [Application example](FULL-EXPEDITION.md) · [Quality policy and contributor checks](QUALITY.md).
