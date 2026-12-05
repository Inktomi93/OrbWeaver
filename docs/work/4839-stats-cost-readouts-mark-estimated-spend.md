---
kind: work
status: open
updated: 2026-12-05
priority: P3
challenge: C
scores: 1,1,1,1,1
area: stats
plan: model-facts
---

# Stats cost readouts mark estimated spend

## What

`OwnerStatsView.costUsd` and the stats cost label in the client show one amount and cannot say part of it is estimated, while the message row now marks an estimated cost and the token figures carry provenance. A stopped or aborted call prices its cut usage as an estimate, so the stats total mixes measured and estimated spend. Carry the estimated share through the stats view and mark it in every cost readout. Source: `reports/lanes/2026-12-05-price-and-usage.md`.

## Why

A total that silently includes estimates reads as measured spend; the message row already tells the user, and the stats page should agree.

## Done when

The stats view carries the estimated share of each cost; every stats cost readout marks it, with a CT case for a mixed total and one for a fully measured total.

## Evidence

Filled at landing: what ran and where its output is.
