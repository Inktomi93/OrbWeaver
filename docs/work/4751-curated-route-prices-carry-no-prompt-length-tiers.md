---
kind: work
status: open
updated: 2026-12-04
priority: P2
challenge: C
scores: 1,1,1,1,1
area: inference
plan: model-facts
---

# Curated route prices carry no prompt-length tiers, so direct OpenAI, Gemini and Haiku turns record no cost

## What

The price tier shape and the OpenRouter overrides reader landed with 4638, but the curated rows for direct OpenAI (above 272K prompt tokens), Gemini 3.1 Pro (above 200K) and Claude Haiku 5.5 (above 100,000) carry no price at all, because nothing reads a curated row's `features.pricing` yet. Seed them with their tiers from the vendor pricing pages once the record reads curated pricing. Source: lane report `reports/lanes/2026-12-04-model-facts-stages-9-10.md`.

## Why

Those routes record their spend as unrecorded unless the user declares a price, and a long prompt would be billed at the short rate if one is declared without tiers.

## Done when

Each of the three routes resolves its curated price with tiers, and a turn on each side of the threshold bills the right tier, with cases.

## Evidence

Filled at landing: what ran and where its output is.
