---
kind: work
status: open
updated: 2026-12-07
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
plan: custom-endpoints
---

# Role floor leftovers: one merge separator, the role knob in cache policy, an assistant-first history and parity coverage

## What

Leftovers from 5085 (`reports/lanes/w3-role-floor-draft-items.json`):

- SHAPE uses the shared `ROLE_MERGE_SEPARATOR` and no copy of its own.
- The Anthropic and Google planners resolve the cache policy with the preset's role knob, as `plan/cache.ts` does.
- On a strict floor, an assistant-first history is repaired the way SHAPE repairs it, or the step says why it leaves it.
- The role-floor parity test adds Google-native and Responses histories from the corpus.

## Why

These are gaps the 5085 lane found after the floor guarantee landed.

## Done when

Each bullet has a case that fails first, and the parity test covers every composing wire.

## Evidence

Filled at landing: what ran and where its output is.
