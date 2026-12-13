---
kind: bug
status: open
updated: 2026-12-13
priority: P2
challenge: C
scores: 1,1,1,1,1
area: chat
plan: source-parts-storage
---

# A multi-depth reply's citations land at the right offsets in the joined text

## What

`shiftedSources` in `packages/server/src/domain/chat/engine/pipeline.ts` folds one depth's sources into the turn aggregate. It adds the earlier leg's own length to the earlier leg's spans and leaves the later leg's spans unshifted. The stored reply is the earlier leg followed by the later leg, so the later leg's spans need the shift and the earlier leg's need none. `tests/server/domain/chat/engine/pipeline-sources.test.ts` asserts the current output. Found by the merge-train code review in `reports/code-reviewer/2026-12-13-merge-train-closeout-inherited-tools.md` (P2-A); not reproduced live.

## Why

A tool-depth reply that cites the web shows its citations at the wrong places in the text, the same class of defect 3599 fixed for a continued reply.

## Done when

A composed case runs a two-depth turn where both depths cite a source and reads every stored span back against the joined text. It fails on the current fold. The fold shifts the later leg, and the unit test asserts the corrected offsets.

## Evidence

Filled at landing: what ran and where its output is.
