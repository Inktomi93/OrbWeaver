---
kind: work
status: doing
updated: 2026-12-07
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
lane: wt/agent-a254ac99b205009ef
plan: model-facts
---

# Wave one review leftovers in inference gates, imports and tests

## What

Fix the P3s from `reports/code-reviewer/2026-12-07-wave1.md`:

- The `parallel_tool_calls` gate in `plan/compose.ts` closes on Ollama only after its model-info reader answers. Close it from the route's own fact on a cold catalog.
- `usage.ts` names a different unpriced reason when several modality prices fail. Restore one fixed order.
- Repoint the importers of `LocalLightModelCache` to `contract/runtime.ts`, then drop the re-export in `contract/local-light.ts`.
- Give `parallel_tool_calls` a production constant, written once in `openai-compat/chat-shapes.ts`.
- Test gaps:
  - `local-server-row-facts` copies the task-to-kind map;
  - `rerank-kernel` checks only some carried fields and reaches `errors.ts` by a relative path;
  - `structured-tool-one-call` uses literal provider ids;
  - the SDK lift case drives a getter the product cannot produce;
  - no case covers a pass that returns more rows than it was given.

## Why

The review found these after wave one merged. Each is small, and none changes a user-visible result today.

## Done when

Each listed site is fixed, and the touched suites pass.

- A cold Ollama catalog sends no `parallel_tool_calls`.
- `rg` finds no import of `LocalLightModelCache` from `contract/local-light.ts`.

## Evidence

Filled at landing: what ran and where its output is.
