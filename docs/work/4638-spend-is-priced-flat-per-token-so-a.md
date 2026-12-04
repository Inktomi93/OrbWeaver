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

Our catalog row carries one USD-per-token input price (`packages/contracts/src/inference/catalog.ts:35`) and the spend ledger folds it flat. Several vendors price a long prompt above a size threshold, and OpenCode's catalog models exactly that with `cost.tier { type: "context", size }` plus per-request `overrides`. If any of our providers tiers, every request above its threshold records less than the vendor charges.

## Why

The ledger is the user's money readout. A flat price on a tiered model is wrong silently, and it is wrong in the direction that flatters the estimate.

## Done when

Each provider we ship is checked against its current price sheet for prompt-size tiers; where one tiers, the tier is modelled on the catalog row and the ledger charges the tier the request fell in, with a case that bills a prompt on each side of the threshold and a cite for the sheet.

## Evidence

Filled at landing: what ran and where its output is.
