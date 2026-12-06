---
kind: bug
status: open
updated: 2026-12-06
priority: P2
challenge: B
scores: 2,2,2,1,1
area: inference
plan: model-facts
---

# LiteRouter costs follow the credit bill and not the upstream list price

## What

Price `:payg` ids from the row's `payg_usd_per_1m`. For every other id, which LiteRouter bills in credits per request step (`model_cost`, `credits`), record a per-request credit price or no measured dollar cost. `literouterModel` prices from `price_usd_per_1m` (`packages/inference/src/catalog/endpoint.ts:392,473`), which equals the upstream list price. Default if the lane must choose: no measured dollar cost for non-`:payg` ids, and the credit step price kept as the declared price.

## Why

The shown and recorded cost belongs to another provider's price list: base ids bill by length step, `:metered` per 5,000 input tokens, and output tokens are not counted. Replies carry only OpenAI token counts and no credit field or header, so the estimate disagrees with the bill for every non-`:payg` id (`docs/law/literouter-api-surface.md`, <https://docs.literouter.com/credits>).

## Done when

A cost case pins one base row, one `:metered` row and one `:payg` row from recorded list rows, each pricing as the vendor bills.

## Evidence

Filled at landing: what ran and where its output is.
