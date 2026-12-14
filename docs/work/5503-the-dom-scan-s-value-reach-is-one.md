---
kind: bug
status: doing
updated: 2026-12-14
priority: P1
challenge: C
scores: 1,1,1,1,1
area: tooling
lane: wt/agent-a3320e80833efcaef
plan: unwired-tool
---

# The dom scan's value reach is one shared, level-batched pass across every sink

## What

The real-tree `pnpm unwired all` run spun in the dom scan with the compiler idle and memo hits climbing, until stopped (deja:97933d8c-900f-4f62-977c-25fff656bf66). The `--trace-sigint` stack names `platformSinks`, `reachedValues`, `heldBy`, `declaredValues` and `laterValues` in `tooling/src/unwired/scans/dom/dom.ts`: each file write's path ran its own backward reach with fresh seen sets, and each reached variable ran a find-all-references. Build one value-reach graph for the whole scan, grown a level at a time across all sinks with each level's asks in one batch, and read each sink's answer off the graph. Keep the rule that only templates a sink takes are asked.

## Why

The per-sink walk grows as sinks times chain length times path variants, and the real tree never finishes the scan, so no whole-tree run completes.

## Done when

A cost case where many sinks share one held chain walks the chain once and is red on the per-sink walk, and a real-tree `pnpm unwired all` finishes the dom scan with its wall time on the heartbeat.

## Evidence

The real-tree run on 9a96d1abb4 (which carries the ValueReach fix) built cleanly but spun in the dom scan's held-names phase until it was interrupted after about half an hour. Its interrupt stack runs `#paged` to `texts` to `drive` to `resume` to `#search` in `tooling/src/unwired/engine/held.ts`. Compiler rounds did not move during the spin, so every answer was memoized; the native batch runs a generator straight through memoized answers, so no ask yielded and exactly one ask was searching the whole time. The spin is one ask going superlinear, not asks duplicating each other. The run logged that ask: `watch held ask over steps=100000 at=packages/inference/src/contract/resolved.ts:230 open=7952`, an open search thousands of frames deep. Separately, planted growth tests show that asks in one page over a shared cycle cost quadratically, because each ask walks the cycle before any settles. A page driver that shares open searches across a page's asks brings that to linear. It is a real fix but not the fix for this spin. Next: read `packages/inference/src/contract/resolved.ts:230`, see what the held walk follows from it, plant that shape at two sizes with one ask, and get a red growth test that names the single-ask cost. The run log is the claude-b job file `main-all5/all.log`.
