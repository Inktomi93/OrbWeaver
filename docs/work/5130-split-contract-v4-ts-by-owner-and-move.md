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

- `packages/inference/src/contract/v4.ts` holds nine types named after an old SDK version. Split them by owner. `FlooredHistory` goes to a new `contract/role-floor.ts`, because `plan/role-floor.ts` is a floor-tier importer. The stream and prompt seam types (`WirePlan`, `BuildPromptArgs`, `StreamDrain`, `DrainCallbacks`, `ResultContext`, `CutToolCall`, `WrapFetchArgs`) go to the contract file that owns that seam, or behind `backends/language-model/` if no floor tier imports them. `MeasuredCost` goes to `backends/wire/`, which is its only consumer, or to the contract file that owns cost and usage.
- Move each per-wire contract (`agent-sdk-backend`, `agent-sdk-execution`, `agent-sdk-native`, `anthropic-backend`, `openai-backend`, `google`, `local-light`, `local-light-kernel`, `local-light-worker`) out of `contract/` and into `backends/<wire>/`, behind that wire's door. Before each move, check that no floor tier (plan, capability, identity) imports the file. One that is imported stays in `contract/`.
- Do not add `contract/backends/`. `contract` is a grouping area (`tooling/src/eslint/inference-tiers.ts`), and `tooling/src/eslint/module-shapes.ts` makes each child of a grouping directory one module. A nested folder would therefore become a barrel.

## Why

`contract/` mixes shared floor types with one wire's private interfaces, and `v4.ts` names nothing it holds. A reader cannot tell what is cross-cutting.

## Done when

`contract/` holds only the types a floor tier needs, and `v4.ts` is gone. The move is a codemod. `pnpm depcruise` and the tier rule pass. The layout section in `docs/law/inference-model-facts-detail.md` states where per-wire contracts live. Land it after 5124, which touches the same files.

## Evidence

Filled at landing: what ran and where its output is.
