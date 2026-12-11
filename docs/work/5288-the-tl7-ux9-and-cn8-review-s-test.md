---
kind: work
status: doing
updated: 2026-12-11
priority: P3
challenge: C
scores: 1,1,1,1,1
area: tests
lane: wt/agent-a8b6611bebe6a71fe
plan: model-facts
---

# The tl7, ux9 and cn8 review's test gaps close

## What

Bundle of the P3 findings in `reports/code-reviewer/2026-12-11-tl7-ux9-cn8-review.md`. F2: a Continue with an authored tail prefill on a route that refuses a prefill beside tools is pinned only by a CT; assert in the turn-teaching suite that the tail code is absent on that turn. F5: `@babel/core` is missing from `COMPILER_TOOLCHAIN_PACKAGES` in `packages/client/vite.config.ts`, so a babel bump keeps serving old compiler cache entries. F6: no test renders the Word list About tab through the real collection `about` seam in `config-teacher.tsx`. F7: the member case in the live-room CT fixture skips the real per-member stream filter `stripChatEventForMember`. F3: the card-text version gate in the embeddings store has no failing test; add one in the change that moves the text encoding to version 2, when version-1 rows become the mismatch.

## Why

Each line can break with no test going red, and F5 can serve stale compiled output after a dependency bump (deja:bf25abe9-2547-406e-bdac-86038ecedfb0).

## Done when

F2, F6 and F7 each have a test that goes red on the planted break, `@babel/core` is in the toolchain digest with the cache-mode test covering it, and F3's test exists or this item names the version-2 change that carries it.

## Evidence

Filled at landing: what ran and where its output is.
