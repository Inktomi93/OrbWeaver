---
kind: work
status: doing
updated: 2026-12-07
priority: P3
challenge: C
scores: 2,0,0,1,1
area: tests
lane: wt/agent-a6f0285de067befa1
plan: model-facts
---

# Tests pick current models unless the case is about a legacy id

## What

Sweep the inference, chat and credentials suites for hardcoded model ids. Move each case to the newest model of the family it exercises. Keep an old id only where the case is about that id (a shut-down, legacy or no-tools control), with a comment naming why.

## Why

Many cases pin models vendors no longer serve to new keys (gemini-2.5-flash, gpt-4o, Sonnet 4.5, Llama 3.1), so they prove behaviour on rows the owner does not run, while the current models' rows go untested.

## Done when

No case outside a named legacy control uses a shut-down or superseded id, and the touched suites pass.

## Evidence

Filled at landing: what ran and where its output is.
