---
kind: work
status: doing
updated: 2026-12-02
priority: P2
challenge: S
scores: 3,3,2,2,3
area: server
lane: turn-shape
plan: buddy
---

# The familiar's turns bypass the conversation shaper every chat turn goes through

## What

CORRECTED after a duplication audit. The premise I wrote was false: the buddy does NOT flatten tool results into text. `entryText` (`substrate/context.ts:60-66`) feeds only the token estimator, `rowsOf` emits real tool-call and tool-result rows, and `flatPart` is the compaction-only copy D366 rules on — so a Done-when that deleted it would delete a ruled behaviour. What survives, and is shared work rather than a second shaper: (a) chat computes a prompt-cache depth (`chat/assembly/shape.ts:470`, passed at `provider-bridge.ts:90`) and the buddy sets none, so every build step resends uncached history on Anthropic and OpenRouter-Claude while `cacheDepthCovering` sits exported from `@orb/inference` with zero buddy uses; (b) the tool-exchange rows are built twice (`chat/assembly/wire-history.ts:572-622` and `substrate/context.ts:178-210`) and the two can share one constructor; (c) the role-handling floor applies to chat and not to the buddy, though the wires backstop adjacency so the Sonnet-steps suspect is unproven and must not be claimed. The loop lift itself is D366's open decision (D366:20) — not this item, and not doable sideways.

## Why

The audit that judged this item found the real duplication one layer down: not a second shaper, a missing cache depth and a second tool-exchange constructor. Claiming a shaper rewrite would have deleted a ruled copy and missed the bug that costs money on every step.

## Done when

A build turn carries the same prompt-cache depth a chat turn carries (asserted by comparing the two on a captured request body), the tool-exchange rows come from one constructor shared with chat, the D366 compaction copy and the token estimator are untouched, and no claim is made about step counts until the role-handling gap is measured.

## Evidence

Filled at landing: what ran and where its output is.
