---
kind: work
status: open
updated: 2026-12-05
priority: P3
challenge: C
scores: 1,1,0,1,2
area: tooling
plan: test-foundation
---

# Three suite-local rooms and children drive the agent-sdk wire in tests

## What

`sdkEngineRoom` (`tests/server/domain/chat/engine/engine-physical.ts`) and `coreSdkRoom` (`core-sdk-fixture.ts`) each compose a server room over their own scripted SDK child (`engine-sdk-physical.mjs`, `core-sdk-physical.mjs`) with the same model literal, and the inference tests hold a third child, `physicalSdkScenario`. Merge them into one `@orb/testkit/node/composed` room over one child on the testkit's `sdk` door, and repoint the importing suites. Also fold the three hand-built retention-stating capability objects in the OpenAI native tests into one builder. Source: the 4772 and 4774 lane report.

## Why

One home per concept: three copies of the agent-sdk test child drift apart and each suite tests a slightly different wire.

## Done when

One composed agent-sdk room and one scripted child serve every importer, `tests/tooling/native-test-reach-boundary.test.ts` follows the child's new path, and the native OpenAI tests share one capability builder.

## Evidence

Filled at landing: what ran and where its output is.
