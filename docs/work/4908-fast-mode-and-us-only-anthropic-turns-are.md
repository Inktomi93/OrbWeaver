---
kind: bug
status: open
updated: 2026-12-06
priority: P2
challenge: B
scores: 2,1,2,1,1
area: inference
plan: model-facts
---

# Fast-mode and US-only Anthropic turns are priced at their real rate

## What

Price a turn whose `usage.speed` is `fast` at the fast-mode rates and one whose `usage.inference_geo` is `us` at the data-residency multiplier. We place both extras (`packages/inference/src/backends/anthropic-messages/extras.ts:21,23`) and price at the flat rate (`packages/inference/src/capability/sources/curated/anthropic.ts:47-64,843-853`). The SDK leaves both fields in `usage.raw`, which no reader reads.

## Why

Live, Opus 5.5 with `speed: "fast"` reports `usage.speed: "fast"`, and Haiku 5.5 with `inference_geo: "us"` reports `usage.inference_geo: "us"`. Token counts equal a standard turn, so the estimate under-reports. The multipliers exist only in the vendor price table, so the rates are docs-strength (<https://platform.claude.com/docs/en/about-claude/pricing#fast-mode-pricing>, `docs/law/anthropic-api-surface-replies.md`).

## Done when

A recorded fast turn and a recorded `us` turn show the documented price in the cost record, and a standard turn is unchanged.

## Evidence

Filled at landing: what ran and where its output is.
