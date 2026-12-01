---
kind: tooling
status: open
updated: 2026-12-01
priority: P3
challenge: D
scores: 1,0,1,0,0
area: tests
plan: buddy
---

# The loop's reported-prompt boundary test derives its context size from the prompt length

## What

The test computed its context size as the prompt and tools divided by the reply reserve, so adding a line to the buddy prompt moved the size past `SMALL_WINDOW_TOKENS` and turned the case red on main. The boundary it proves is about the reported prompt being counted once, not about the prompt's byte length. Use a fixed size and assert the prompt and tools are non-zero, so the case no longer moves with the instruction text.

## Why

A prompt edit should not redden a loop accounting test, and the red blocked the tree.

## Done when

The case passes with a fixed context size and no longer moves when the prompt text grows.

## Evidence

Filled at landing: what ran and where its output is.
