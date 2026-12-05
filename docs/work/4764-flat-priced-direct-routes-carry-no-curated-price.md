---
kind: work
status: open
updated: 2026-12-05
priority: P2
challenge: C
scores: 1,1,1,1,1
area: inference
plan: model-facts
---

# Flat-priced direct routes carry no curated price, so their turns record no cost

## What

4751 seeded curated prices only for routes that tier by prompt length. Direct OpenAI models priced flat (the smaller GPT models), and the Gemini and Claude models that do not tier, still carry no curated price, so a turn on them records its cost as unrecorded unless the user declares one. Seed each shipped direct route's flat price from its vendor pricing page, through the same curated pricing reader, citing the page and its date. Source: the lane report for 4676, 4751 and 4752.

## Why

Spend on a direct route is unrecorded for every model the tier seeding skipped.

## Done when

Every curated direct chat route states its price with a cite, and a turn on each records a cost, with a case per vendor.

## Evidence

Filled at landing: what ran and where its output is.
