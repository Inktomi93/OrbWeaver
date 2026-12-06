---
kind: work
status: open
updated: 2026-12-06
priority: P3
challenge: B
scores: 1,2,1,1,1
area: inference
plan: model-facts
---

# Route prices can state time-of-day windows

## What

DeepSeek bills half price off-peak (peak 01:00-04:00 and 06:00-10:00 UTC on weekdays, excluding Chinese public holidays), and `TokenPricing` has no time-of-day window, so the curated rows carry no DeepSeek price rather than a flat price that is wrong half the day (deja:46c4a72e-b143-4127-90fd-269d7193fc55). Source: `reports/code-reviewer/2026-12-05-deepseek-docs-diff.md`.

## Why

Unpriced DeepSeek turns record no cost, so stats under-report spend on a route the owner uses.

## Done when

Route prices can state weekday time windows with their own rates; the spend fold prices a call by its UTC time; DeepSeek's rows carry both rates; the holiday exclusion is recorded as estimated, not computed, with a case per window edge.

## Evidence

Filled at landing: what ran and where its output is.
