---
kind: work
status: open
updated: 2026-12-11
priority: P3
challenge: C
scores: 1,1,0,1,1
area: inference
---

# The two chat runners gate their cache logging differently, so zero-marker responses turns emit it and chat turns do not

## What

`openai-compat/responses.ts` passes its cache log event unconditionally while `chat.ts` passes it only when breakpoints were placed, under a declaring comment that gates logging on placement rather than dialect. The shared logger (`language-model/result.ts`) logs whenever the event is defined and does not re-gate zeros, so a responses turn under implicit caching logs `breakpointsPlaced: 0` beside real cache read/write figures while the equivalent chat turn logs nothing. No test pins either side.

## Why

Shadow-path divergence with the canonical gate's reason written down against it: without a ruling the siblings drift further, and the divergence fires on every responses turn today.

## Done when

Name the ruling — gate responses to match the placement condition, or declare the ungated form in both comments — and plant the assertion on whichever side the ruling picks, red before the aligning change.

## Evidence

Filled at landing: what ran and where its output is.
