---
kind: bug
status: open
updated: 2026-12-04
priority: P2
challenge: A
scores: 2,2,2,2,2
area: inference
plan: model-facts
---

# Spend is priced flat per token, so a vendor that tiers by prompt size is under-charged

## What

Our spend folds one USD-per-token input price, and the only priced row is an OpenRouter catalog entry (`packages/contracts/src/inference/catalog.ts:35`). The route price shape is `tokenPricingSchema` inside `features` (`packages/contracts/src/inference/usage.ts:46`, wired at `features.ts:324`), and it carries no prompt-size tier, so a vendor that prices a long prompt above a threshold is billed flat. A direct OpenAI request above its threshold is charged more for the whole request, so the ledger under-records the money.

## Why

The ledger is the user's money readout. A flat price on a tiered model is wrong silently, and it is wrong in the direction that flatters the estimate.

## Done when

Each provider we ship is checked against its current price sheet for prompt-size tiers; where a route tiers, the tier is modelled on that route's `tokenPricingSchema` inside `features` rather than on the model-level catalog entry, the ledger charges the tier the request fell in, and a case bills a prompt on each side of the threshold with a cite for the sheet. If no shipped route tiers, the item lands as a recorded audit rather than a code change.

## Evidence

Filled at landing: what ran and where its output is.
