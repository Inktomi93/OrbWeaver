---
kind: work
status: open
updated: 2026-12-01
priority: P2
challenge: B
scores: 2,1,1,2,2
area: tooling
plan: buddy
---

# A snap stage's own connection cannot hatch the familiar

## What

`pnpm snap / --dirty --stage-connection local` binds the stage owner's chat role to a `vllm` row that does not declare tool calls, so the hatch popup lists it disabled (`option "snap stage local engine · qwen3.8-27b" [disabled]`) next to the operator's cloned dev-db row, and a snap drive can only hatch from that second row — which means a diagnosis run reaches into data the stage was supposed to keep it out of. The row also gives no per-row reason: a person sees a greyed option and the popup's one sentence about tool calls, not which connection lacks what. Snapshot: run slot `reports/runs/snap/main-2058794-2026-12-01T19-42-06-478Z`.

## Why

Every snap drive of the familiar needs a hatchable connection, and the stage deliberately starts without one; the operator's dev db is not the place to get it.

## Done when

`--stage-connection local` authors a connection that declares tool calls, so the hatch picker enables it and a snap drive hatches from it alone with no dev-db connection present; a disabled option names the capability it lacks on the row or through its `aria-describedby`; a test asserts the stage connection input declares tools.

## Evidence

Filled at landing: what ran and where its output is.
