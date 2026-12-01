---
kind: bug
status: open
updated: 2026-12-01
priority: P3
challenge: B
scores: 3,2,1,1,0
area: server
plan: unwired-code
---

# Small members get wired to the readers their verdicts named

## What

Wire each to its intended reader: `defaultModeRow` reads the `assistant` speaker it restates (`packages/server/src/domain/chat/assembly/names.ts`); the web weave places dew drops from `WeaveDewDrop` x and y (`packages/ui/src/art/web-weave/web-weave-geometry.ts`); the schema-forge caller reads the out element `path` (`packages/contracts/src/refinery/schema-forge.ts`); boot reclaim consults `WorkloadContribution.resume` per kind as its header says (`packages/server/src/domain/workloads/contract/contribution.ts`), checked against the buddy build's restart path; the broker log handler logs the parsed `label` (`packages/server/src/infra/plugin-host/contract/process-protocol.ts`). Owner ruling: wire; delete a member only with evidence it has no product use.

## Why

Each owner verdict names a reader that no longer reads the member. For `resume`, the buddy build relies on idempotent restart, so wire boot reclaim to it or correct the header after checking that path.

## Done when

Each member is read by its intended reader with a red-first test, or the lane reports evidence for a deletion; the graph reports none of the rows.

## Evidence

Filled at landing: what ran and where its output is.
