---
kind: work
status: open
updated: 2026-12-08
priority: P3
challenge: C
scores: 1,1,1,0,0
area: inference
plan: model-facts
---

# Inference contracts derive each shape and spelling from one home

## What

- `packages/contracts/src/inference/capability/facts.ts:83` `AttemptCite`: derive it from `capabilityEvidenceSchema` (`capability/override.ts:58`) with `dated` optional, and build the cite in `packages/inference/src/capability/synthesize.ts:72` from the parsed evidence.
- `packages/contracts/src/inference/builtin-providers.ts:808` `BuiltinRowId`: export it and make `BuiltinProviderId` (`providers.ts:36`) that type.
- `packages/contracts/src/inference/builtin-providers.ts:222,260,316` `serves`: spread `TEXT_TASKS` and add the extra tasks.
- `packages/inference/src/capability/sources/advertised/openrouter.ts:42` `PARALLEL_TOOL_CALLS_PARAMETER`: import `PARALLEL_TOOL_CALLS_FIELD` (`packages/contracts/src/inference/server-fact.ts:28`).
- `packages/contracts/src/inference/wire-subset.ts:146,162` keyword tests: read keywords through a `JsonSchemaKeyword`-typed constant or helper, so a misspelt keyword fails tsc.
- `packages/contracts/src/inference/warnings.ts:280` `emittedWarningSchema`: add a type test that every `ResolvedWarning` branch is assignable to the schema output, as a new type test under `tests/contracts/inference/` does for the image branches.
- `packages/contracts/src/inference/usage.ts:709` `foldNestedUsage`: type `fill` as `Pick<ChatUsage, "model" | "contextWindow" | "maxOutputTokens">`.

## Why

Each site re-declares a shape or a vocabulary member that has one home, so a change to the home leaves the copy behind: a text task added to `TEXT_TASKS` misses three rows, and a warning branch with no schema branch is refused at runtime.

## Done when

Each listed site reads its home; `rg` finds no hand-listed text-task run in `builtin-providers.ts` and no second `parallel_tool_calls` literal; the new warning type test fails when one schema branch is removed.

## Evidence

Filled at landing: what ran and where its output is.
