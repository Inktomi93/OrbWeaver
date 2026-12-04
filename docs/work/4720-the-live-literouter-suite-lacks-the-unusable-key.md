---
kind: bug
status: open
updated: 2026-12-04
priority: P3
challenge: D
scores: 0,0,0,1,0
area: inference
plan: model-facts
---

# The live LiteRouter suite lacks the unusable-key skip, a skip reason and the shared key names

## What

`tests/inference/live/literouter.int.test.ts` skips with no reason, has no rule that a 401 or 403 means the key is unusable, and hardcodes its key name instead of reading `PROVIDER_KEY_NAMES_BY_PROVIDER`. The Ollama not-JSON line branch has no case. Review: `reports/code-reviewer/2026-12-04-model-facts-wire.md` P3-4 and P3-5.

## Why

The plan's live-suite pattern says an expired key skips with that reason; otherwise a dead key reads as a product failure.

## Done when

A 401 or 403 skips with a key-unusable reason, an absent key skips with its name, the key name comes from the shared table, and the Ollama not-JSON line has a case.

## Evidence

Filled at landing: what ran and where its output is.
