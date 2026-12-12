---
kind: bug
status: open
updated: 2026-12-12
priority: P2
challenge: C
scores: 1,1,1,1,1
area: buddy
plan: inference-flow
---

# A familiar's last round is cut to the window of the route it is sent on

## What

`runRound` clamps the session size on the loop's tool route, then sends the tool-less final round on whatever route the selector picks, so a split row whose chat-completions route has a smaller window gets an over-window request on that round. The buddy loop's compaction turn and restatement step are sized on the tool route but sent tool-less too (`buddy/verbs/loop.ts`). Each sizes on its own send's route through the turn-route door. Sources: `reports/lanes/2026-12-11-rv14-route-verdicts.md` deferred items, `reports/code-reviewer/2026-12-11-rv14-review.md` F6.

## Why

Same defect class as 5314: a size read off one route while the request goes to another, which the provider refuses.

## Done when

The final round, the compaction turn and the restatement step each size on their own route, with a red-first composed test through `buddy.chat` that scripts `BUDDY_ROUNDS_MAX` tool-call rounds on a finite reply plan at the provider edge.

## Evidence

Filled at landing: what ran and where its output is.
