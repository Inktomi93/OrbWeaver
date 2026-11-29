---
kind: bug
status: open
updated: 2026-11-29
priority: P3
challenge: C
area: server
plan: unwired-code
---

# Small dead members whose verdicts name readers that no longer read them

## What

Read or delete each: `defaultModeRow`'s restated `assistant` (`packages/server/src/domain/chat/assembly/names.ts`); `WeaveDewDrop` x and y (`packages/ui/src/art/web-weave/web-weave-geometry.ts`); the schema-forge out element `path` (`packages/contracts/src/refinery/schema-forge.ts`); `WorkloadContribution.resume` (`packages/server/src/domain/workloads/contract/contribution.ts`), which boot reclaim never consults though its header says it decides; and the broker log `label` (`packages/server/src/infra/plugin-host/contract/process-protocol.ts`).

## Why

Each owner verdict names a reader that no longer reads the member. For `resume`, the buddy build relies on idempotent restart, so wire boot reclaim to it or correct the header after checking that path.

## Done when

Each member is read by a real reader with a test or deleted, the boot reclaim header matches its code, and the graph reports none of the rows.

## Evidence

Filled at landing: what ran and where its output is.
