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

- `packages/inference/src/contract/v4.ts` dissolves. Its only floor-tier import is `FlooredHistory`, which `plan/role-floor.ts` and `plan/compose.ts` use. Every other type in it has only `backends/*` importers.
  - `FlooredHistory` goes to a new `contract/role-floor.ts`.
  - `WirePlan`, `BuildPromptArgs`, `StreamDrain`, `DrainCallbacks`, `ResultContext`, `CutToolCall` and `WrapFetchArgs` go to `backends/language-model/`, behind its door. The sibling backends (google, openai-compat, anthropic-messages) already depend on `language-model/`, but they reach its files through deep relative paths instead of the door. Route those imports through the door in the same change.
  - `MeasuredCost` goes to `backends/wire/`, which holds its only consumer.
  - Delete `contract/v4.ts` outright, with no stub left behind.
- Move each per-wire contract into `backends/<wire>/`, behind that wire's door. That covers `agent-sdk-backend`, `agent-sdk-execution`, `agent-sdk-native`, `anthropic-backend`, `openai-backend`, `google`, `local-light`, `local-light-kernel` and `local-light-worker`. Before each move, check that no floor tier (plan, capability, identity) imports the file. One that is imported stays in `contract/`.
- Do not add `contract/backends/`. `contract` is a grouping area (`tooling/src/eslint/inference-tiers.ts`), and `tooling/src/eslint/module-shapes.ts` makes each child of a grouping directory one module, so a nested folder becomes a barrel.

## Why

`contract/` mixes shared floor types with one wire's private interfaces, and `v4.ts` names nothing it holds. A reader cannot tell what is cross-cutting.

## Done when

`contract/v4.ts` no longer exists. `contract/` holds no type that only `backends/` imports. No backend reaches another backend's files by a deep relative path. The move is a codemod. `pnpm depcruise` and the tier rule pass. The layout section in `docs/law/inference-model-facts-detail.md` states where per-wire contracts live. Land it after 5124, which touches the same files.

## Evidence

Filled at landing: what ran and where its output is.
