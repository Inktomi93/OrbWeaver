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

The real-tree run on 9a96d1abb4 spun in the dom scan's held-names phase until interrupted. Compiler rounds did not move during the spin, so one ask was searching alone. The run logged it: `watch held ask over steps=100000 at=packages/inference/src/contract/resolved.ts:230 open=7952 set=0`, the `chatLabelOf` label, one deep open chain and no cycle. Cause, reproduced by the red test `tests/tooling/unwired/held-label-growth.int.test.ts`: answers are keyed by node and position; each member read adds a step to the position, and a parameter re-asks every caller's argument at the same position. A value passed through branching wrappers therefore reaches a shared node at a distinct position per route. `POSITIONS_PER_NODE` in `tooling/src/unwired/engine/held.ts` bounds only grown positions, on the stated premise that a position with no repeat is one per asking site. Branching routes break that premise: the plant costs 638 steps at six layers and 40,958 at twelve, two to the power of the added layers. A page driver sharing open searches across asks was measured and rejected: it fixes a cold-cache cost the real tree does not have and adds about 80 percent on nested asks; its patch is in `reports/unwired/held-page-sharing.patch`. The label should not be asked at all; that is 5517.
