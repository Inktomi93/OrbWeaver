---
kind: bug
status: doing
updated: 2026-12-01
priority: P1
challenge: B
scores: 1,1,1,2,2
area: tests
lane: stream-ct-red
plan: buddy
---

# The in-flight streaming case counts chat calls across the hatch, so it can hold the wrong step

## What

`tests/client/features/buddy/den-stream.ct.tsx:74` times out at 30 s on main `cc9b124386` (1 failed, 1 passed), reproduced identically on a clean worktree by `den-copy-and-rows`. The case holds the SECOND `/chat/completions` call (`chatCalls === 2`, `:95-100`) and calls that step 2, assuming the build's first step is the first chat call. A hatch that also reaches the model (the familiar names itself) spends a chat completion first, so the held call becomes step 1 and the test waits for a step 2 that never arrives. The assumption is the bug: count the build's own calls, not every chat call the root makes — hold on a provider call the case can identify (the first one whose messages carry the ask), or make the hatch's call use the structured door and assert that. Evidence: `CT_PORT=3241 pnpm test:ct tests/client/features/buddy/den-stream.ct.tsx` → 1 failed / 1 passed, failure at `:678` `Test timeout of 30000ms exceeded`.

## Why

This is the case that proves a step is visible while the next model call hangs — the whole point of 4437 — and it is red on main, so the streaming proof is currently a red nobody can read.

## Done when

The case holds the build's own next call deterministically (an identified request, not a counter), passes on main, and still fails if the live tail is removed; the hatch's model call is named in the case's comment so the next author does not re-introduce the counter.

## Evidence

Filled at landing: what ran and where its output is.
