---
kind: work
status: open
updated: 2026-12-06
priority: P3
challenge: A
scores: 3,2,2,2,1
area: inference
plan: model-facts
---

# The OpenAI row can ask for a service tier and prices the tier the reply reports

## What

Add a connection setting for `service_tier` (`default`, `flex`, `fast`), send it through the typed `serviceTier` option on both routes, and price a turn from the tier the reply reports. The witness comment in `packages/inference/src/backends/wire/vendor-metadata-witness.ts:68,87` cites a removed work item; point it at this item.

## Why

Live, `gpt-6-luna` on Chat serves `flex` and `fast` and reports each back in `service_tier`. The docs say `fast` reads back as `priority`; it reads back as `fast`, so the reply is the truth (`docs/law/openai-api-surface.md`, <https://developers.openai.com/api/docs/guides/flex-processing>). No request states a tier today, so a user cannot buy the cheaper or faster tier.

## Done when

A turn body carries the chosen tier, the reported tier lands on the turn, the cost record uses that tier's rates, and the witness comment cites this item.

## Evidence

Filled at landing: what ran and where its output is.
