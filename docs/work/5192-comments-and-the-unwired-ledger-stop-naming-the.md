---
kind: work
status: open
updated: 2026-12-09
priority: P3
challenge: D
scores: 0,0,0,1,0
area: inference
plan: model-facts
---

# Comments and the unwired ledger stop naming the quality dial

## What

Delete or correct the prose that still names the removed preset `quality` dial: `packages/inference/src/contract/resolve.ts` line 21, `packages/client/src/features/preset/components/capability-gate.tsx` line 7, `packages/ui/src/primitives/toggle/toggle.tsx` lines 14-15, the stray `for it .` in the header of `packages/server/src/domain/preset/verbs/resolve-effective.ts`, and the stale `quality` key in `tooling/src/unwired/ledger.jsonl`.

## Why

Review of the quality dial's removal found these readers of a field that no longer exists; a comment that names removed behavior is a defect under the comment rules.

## Done when

`rg -i quality` over those five files returns no reference to the preset dial, and the unwired ledger holds no row for the removed member.

## Evidence

Filled at landing: what ran and where its output is.
