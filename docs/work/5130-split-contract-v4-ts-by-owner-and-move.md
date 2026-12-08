---
kind: work
status: open
updated: 2026-12-08
priority: P3
challenge: B
scores: 2,1,1,1,2
area: inference
plan: model-facts
---

# Split contract/v4.ts by owner and move per-wire contracts into their backends

## What

- `packages/inference/src/contract/v4.ts` dissolves. `FlooredHistory` is its only type a floor tier imports (`plan/role-floor.ts`, `plan/compose.ts`); it goes to a new `contract/role-floor.ts`.
  - `WirePlan`, `BuildPromptArgs`, `StreamDrain`, `DrainCallbacks`, `ResultContext`, `CutToolCall` and `WrapFetchArgs` go behind the `backends/language-model/` door that 5131 adds.
  - `MeasuredCost` goes to `backends/wire/`, which holds its only consumer.
  - Delete `contract/v4.ts` outright, with no stub.
- Move each per-wire contract into `backends/<wire>/`, behind that wire's door: `agent-sdk-backend`, `agent-sdk-execution`, `agent-sdk-native`, `anthropic-backend`, `openai-backend`, `google`, `local-light`, `local-light-kernel` and `local-light-worker`. Before each move, check that no floor tier (plan, capability, identity) imports the file. One that is imported stays in `contract/`.
- Do not add `contract/backends/`. `contract` is a grouping area (`tooling/src/eslint/inference-tiers.ts`), and `tooling/src/eslint/module-shapes.ts` makes each child of a grouping directory one module, so a nested folder becomes a barrel.

## Why

`contract/` mixes shared floor types with one wire's private interfaces, and `v4.ts` names nothing it holds. A reader cannot tell what is cross-cutting.

## Done when

`contract/v4.ts` no longer exists. `contract/` holds no type that only `backends/` imports. The move is a codemod, and `pnpm depcruise` passes with the sibling-door rule from 5131. The layout section in `docs/law/inference-model-facts-detail.md` states where per-wire contracts live. Land it after 5131.

## Evidence

Filled at landing: what ran and where its output is.
