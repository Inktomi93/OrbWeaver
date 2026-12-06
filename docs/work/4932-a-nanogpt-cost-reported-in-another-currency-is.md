---
kind: bug
status: open
updated: 2026-12-06
priority: P3
challenge: C
scores: 1,0,2,0,1
area: inference
plan: model-facts
---

# A NanoGPT cost reported in another currency is not recorded as dollars

## What

Make `reportedCostOf` read `usage.currency` and record no measured dollar cost for a currency other than USD (`packages/inference/src/backends/v4/result.ts:65-80`).

## Why

NanoGPT reports `usage.cost` in `XNO` when the request is paid from a Nano balance, and the reader records it as USD. Docs-only: the probe account pays from a USD balance and every reply carried `usage.currency: "USD"`, so no probe could show it (`docs/law/nanogpt-api-surface.md`, <https://docs.nano-gpt.com/migrate-from-openrouter>).

## Done when

A usage frame with `currency: "XNO"` records no measured dollar cost, and a `USD` frame records its cost as before.

## Evidence

Filled at landing: what ran and where its output is.
