---
kind: bug
status: doing
updated: 2026-12-02
priority: P2
challenge: A
scores: 2,2,2,2,2
area: client
lane: den-regressions
plan: buddy
---

# The Den prints an ask last even when the model wrote it first

## What

`den-transcript.ts:416-418` reorders an assistant entry's calls to non-ask-first, ask-last, and its comment says "the loop runs a step's ask after its other calls". D370 rules the opposite — the ask waits where the model wrote it — and `ec4d4dc2a2` deleted that reorder from both the run loop and the store; the SDK round keeps batch order too.

## Why

The console shows a different order from the one that ran. After a question is answered, the calls the model wrote after it have already executed, and the transcript says they came first — the exact disagreement the 4463 work was meant to end.

## Done when

The transcript prints a step's calls in the order the record holds them; the comment states the await rather than a reorder; a case with an ask then a bash call asserts the ask prints first, with the waiting state on the ask.

## Evidence

Filled at landing: what ran and where its output is.
