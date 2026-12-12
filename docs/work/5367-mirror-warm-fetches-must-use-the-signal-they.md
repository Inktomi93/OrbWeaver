---
kind: bug
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,0,0,1,1
area: inference
plan: inference-flow
---

# Mirror warm fetches must use the signal they are handed

## What

`Mirror.warm`'s `fetch: (signal: AbortSignal) => …` accepts a zero-parameter callback, so a caller can ignore the signal and dial with another. Every current caller in `catalog-warms.ts` uses the handed dial. Type it so the dial is reachable only through the signal it is handed (for example the fetch receives a dial built on that signal, not the signal alone). Source: `reports/code-reviewer/2026-12-12-iw24-review.md`.

## Why

5331's done line says the signal is tied by type; today it is only offered.

## Done when

A `.test-d.ts` case refuses a warm fetch that dials without the handed signal.

## Evidence

Filled at landing: what ran and where its output is.
