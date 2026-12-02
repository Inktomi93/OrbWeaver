---
kind: bug
status: doing
updated: 2026-12-02
priority: P1
challenge: A
scores: 2,2,2,2,2
area: server
lane: turn-budget
plan: buddy
---

# Every build step resends uncached history: a buddy turn has no cache depth

## What

Chat computes a prompt-cache breakpoint depth from the assembly (`packages/server/src/domain/chat/assembly/shape.ts:470`) and passes it at `engine/provider-bridge.ts:90`. The buddy's turn (`domain/buddy/verbs/loop.ts:193-204`, and its chat-area turn at `chat.ts:115`) sets none, so `resolve-cache.ts:44` returns a null depth — on Anthropic and OpenRouter-Claude every step of a build resends the whole history uncached. `cacheDepthCovering` is already exported from `@orb/inference` and has no buddy caller. Evidence: a duplication audit at `b20d73dd` (report `reports/code-reviewer/2026-12-02-buddy-chat-duplication.md`), code-read; no capture was taken.

## Why

A 19-step build on Sonnet pays full input price on the same 45k prompt nineteen times; the cache breakpoint exists, is shared, and simply is not passed on the buddy's path.

## Done when

A build turn passes the same cache depth a chat turn does, proven by capturing both bodies on one connection and comparing the cache markers; the depth comes from the shared helper, not a second derivation; a test fails if the buddy path drops it again.

## Evidence

Filled at landing: what ran and where its output is.
