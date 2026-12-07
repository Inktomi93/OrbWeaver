---
kind: work
status: open
updated: 2026-12-07
priority: P3
challenge: C
scores: 1,0,1,1,0
area: inference
plan: model-facts
---

# Final-wave review leftovers: audit cut, price-step doc and two test claims

## What

From the final-wave review: the structured-vehicle inventory audit still drops a length cut silently (`structured.ts`); the price-step ruling (a step carries no fast or region parts; the order is step, windows, tiers, fast, region) lives only in a test comment and belongs in the `priceStepSchema` doc in `pricing.ts`; the Opus matrix case asserts adaptive thinking but not the high effort its comment claims; the preset readout CT no longer proves the Utility profile replaced the held one.

## Why

A silent cut breaks the witness rule, a ruling in a test comment is lost, and a test that claims more than it checks proves nothing.

## Done when

The structured audit cut fails visibly, the schema doc states the ruling, and both tests assert what their titles say, each red-first.

## Evidence

Filled at landing: what ran and where its output is.
