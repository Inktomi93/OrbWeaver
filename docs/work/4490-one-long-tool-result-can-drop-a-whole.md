---
kind: bug
status: doing
updated: 2026-12-02
priority: P2
challenge: B
scores: 1,1,2,2,2
area: server
lane: turn-budget
plan: buddy
---

# One long tool result can drop a whole step, instead of being clipped

## What

`OUTPUT_CHARS_MAX` lets a single bash result pass any window, and the newest `KEEP_RECENT_STEPS` steps are never trimmed, so the send (`packages/server/src/domain/buddy/verbs/loop.ts:420-425`) and the compaction turn (`substrate/context.ts:274-281`) can both fail `contextOver` because one command printed too much. Upstream clips each tool part at 2,000 characters instead of letting the tool result decide the turn. Found by the harness-parity comparison (report `reports/lanes/2026-12-02-harness-parity.md`); no source file changed by it.

## Why

A build that dies on `contextOver` because a command was verbose is the host losing a step to a fact the model cannot control — and the fix is a clip, not a bigger window.

## Done when

A tool result is clipped to a stated per-part cap before it can reach the send or the compaction turn, the cap is one constant with its reason, a test drives a huge command through a small window and the step survives with a clipped result, and the step's record says the result was clipped.

## Evidence

Filled at landing: what ran and where its output is.
