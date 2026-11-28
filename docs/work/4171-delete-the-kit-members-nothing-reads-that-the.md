---
kind: work
status: doing
updated: 2026-11-28
priority: P3
challenge: C
area: kit
lane: wt/agent-a443c924bc3c4031b
plan: unwired-code
---

# Delete the kit members nothing reads that the unwired judge pass found

## What

- `ColorParseOutcome.error` (packages/kit/src/safe-color/index.ts): parseCssColorToSrgb (safe-color/index.ts:201) reads only ok and color; the failure carries nothing any caller reads, so the outcome collapses to the color or null
- `MacroArgViolation.argIndex` (packages/kit/src/macro/types.ts): written at kit macro/metadata.ts:94; the message at metadata.ts:96 already spells the index and name, and no reader takes the fields (ast-grep ts+tsx and rg: declaration and writer only)
- `MacroArgViolation.argName` (packages/kit/src/macro/types.ts): written at kit macro/metadata.ts:95; the message at metadata.ts:96 already carries it; no reader
- `msToWallClock.second` (packages/kit/src/time/index.ts): both callers (server primitives/serde/chat/index.ts:414, domain/import/substrate/chat-input.ts:235) format a minute-precision SillyTavern date and never take second
- `pairwiseCosineCooperative.n` (packages/kit/src/vector-math/index.ts): the one caller (server domain/discovery/substrate/hub-math.ts:92) destructures only sim; n is vecs.length, which the caller already holds
- `AppearanceManifestRowShape.incompatibleWith` (packages/kit/src/appearance-manifest/index.ts): no manifest row sets it (rg incompatibleWith: only the declarations at kit appearance-manifest/index.ts:81,177, client appearance-carrier-manifest.ts:73 and the copy at index.ts:450), so the matrix always reports \[]; drop it from the kit row shape, the client AppearanceCarrierRow and appearanceMatrixContractRowSchema
- `JsonSchemaLiftError.cause` (packages/kit/src/json-schema/lift.ts): no construction passes the options argument (all ten throws at kit json-schema/lift.ts:106-249 pass two arguments), so the cause branch at lift.ts:63 never runs

## Why

Each member is written or declared and no production code reads it; the graph row, an ast-grep property-read sweep over ts and tsx and a literal rg found no reader outside tests. A dead member hides the live shape from the next author.

## Done when

Every listed member and its writers are gone; a scoped unwired graph run over the package reports none of the listed keys; the affected suites pass.

## Evidence

Filled at landing: what ran and where its output is.
