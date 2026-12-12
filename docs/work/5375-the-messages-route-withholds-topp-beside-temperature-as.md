---
kind: bug
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
plan: inference-flow
---

# The Messages route withholds topP beside temperature as the SDK does

## What

The installed `@ai-sdk/anthropic` drops `topP` when `temperature` is set on an Anthropic model, but the plan reports `topP` as sent on the Messages route. Make the plan withhold `topP` beside `temperature` on that route and name the drop. Source: `reports/lanes/2026-12-12-iu26-inference-review-p3s.md` draft 1.

## Why

The plan reports a sampler as sent that the SDK drops, so the user is told a setting rode when it did not.

## Done when

A red case in the unsupported-settings suite shows the plan withholding `topP` beside `temperature` on the Messages route and naming the drop.

## Evidence

Filled at landing: what ran and where its output is.
