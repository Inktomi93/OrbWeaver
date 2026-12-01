---
kind: work
status: doing
updated: 2026-12-01
priority: P1
challenge: A
scores: 2,2,2,2,2
area: buddy
lane: window-and-echo
plan: buddy
---

# A build step cannot say which window, size or samplers it ran with, or where each came from

## What

The loop's context size is `requested ?? window`, clamped by `windowForPreset` against the resolved generation capability (`domain/buddy/substrate/context.ts:34-46`), and compaction keys on that size. The window itself has three possible sources — a declared declaration beats it, `servedWindowOf` reads an own server's stated `contextLength` or its `contextFloor` as an ESTIMATE (`resolve/resolve-task.ts:170-181`), and a hosted row takes `advertisedFor` from its catalog (`catalog/openrouter.ts` `context_length`) — but the step record carries only `tokensIn`/`tokensOut`, so a live run that collapses from 29k to 3.7k (4466) cannot be told from a run that simply grew. Record per step, on the existing ring and the same `BuddyStepRef`: the window the capability resolved, whether it was stated or estimated, the buddy's size and its `requested` (and the clamp when one applies), `smallWindow`, and the samplers/effort actually sent, each with its source. One read then answers "what was this step told it had, and who said so".

## Why

Every model-comparison run today ended in a guess about the window: a hosted Sonnet collapsing at 29k is indistinguishable from a local row on the 8192 floor unless the step says which number it ran and where it came from.

## Done when

`__orb.buddy(id)` returns, per step, the window, stated-vs-estimated, the size and requested, smallWindow, and the sampler/effort set with a source for each; a hosted run and a floored local run read differently in the trace without reading logs; a test pins one of each.

## Evidence

Filled at landing: what ran and where its output is.
