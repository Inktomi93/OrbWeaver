---
kind: work
status: doing
updated: 2026-12-01
priority: P2
challenge: S
scores: 2,2,2,3,3
area: inference
lane: resolve-explain
plan: inference-flow
---

# A connection cannot say which input won, in what order the resolver tried them

## What

The resolver knows every source a fact can come from and the order it tries them — a window declared on the connection, an own server's stated `contextLength` or its `contextFloor` as an estimate (`packages/inference/src/resolve/resolve-task.ts:170-181`), a hosted row's `advertisedFor` catalog entry (`catalog/openrouter.ts`), then the task/preset override clamped by `windowForPreset` — but the only thing it returns is the final capability. The connection editor can show that a fact is estimated (`packages/client/src/features/credentials/lib/connection-capability-fact-model.ts`, `FACT_NAMES`, `estimatedBy`) and never says what it was before, or what else answered and lost. Add an owner-only `resolveExplain(connectionId, task)` that runs the SAME resolver and returns, per fact (window, maxOutput, samplers, tools, structured, reasoning), each source it tried with its value and whether it won, plus the final capability. It must be the resolver's own record, not a second re-derivation, or it will drift from what a turn actually sends.

## Why

Every model comparison today ended in a guess about the window or the samplers: a hosted Sonnet that shrinks at 29k and a local row on the 8192 floor look identical from outside, and the fix is not another log line but the resolver's own decision path.

## Done when

`resolveExplain` answers for a local row and a hosted row with per-fact sources in the order tried, each marked won or lost, and the winning values equal what the turn actually sends (asserted by comparing against a captured request body); a declared window shows the floor it replaced; a catalog miss names the miss rather than showing a bare number.

## Evidence

Filled at landing: what ran and where its output is.
