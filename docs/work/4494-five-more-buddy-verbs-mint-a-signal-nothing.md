---
kind: bug
status: doing
updated: 2026-12-02
priority: P2
challenge: B
scores: 1,1,1,2,2
area: server
lane: turn-semantics
plan: buddy
---

# Five more buddy verbs mint a signal nothing can abort

## What

4486 threaded the caller's signal into the chat-area turn, and found the same shape five more times: other buddy verbs build a never-aborted `AbortController` of their own (`lifecycle.ts:229`, `hatch-run.ts:81`, `react.ts:84`, `hatch.ts:175`, `memory.ts:201` — the list the lane recorded), so a long generation behind any of them cannot be stopped once it starts. Each is a generation call whose caller already holds a signal. Thread the caller's signal, map an abort to that verb's own cancelled answer, and keep the never-aborted control only where a verb genuinely owns a lifetime no caller can end (say which and why).

## Why

A cancel that stops one door and not the other four is worse than none: the person learns that Stop sometimes means nothing.

## Done when

Each of the five verbs takes the caller's signal end to end, an abort ends that verb with its own cancelled outcome, no verb mints a controller a caller cannot reach, and a test cancels one of them mid-generation and asserts it ended rather than completed.

## Evidence

Filled at landing: what ran and where its output is.
