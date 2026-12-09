---
kind: work
status: open
updated: 2026-12-09
priority: P2
challenge: B
scores: 2,1,1,1,2
area: server
plan: package-and-domain-layering
---

# Stats splits into a base spend ledger and an aggregator for reads and rebuild

## What

Split `packages/server/src/domain/stats`: `applyStatsDelta` and the ledger writes chat, imagery, embeddings, character and credentials use go to a base-tier domain; the reads, rebuild-from-canon (`persistence/rebuild-from-canon.ts`) and reconcile, which scan other domains' tables and import chat values (`substrate/rebuild-rollups.ts`), go to the aggregator tier. Evidence: `reports/scout/2026-12-09-domain-placement.md`.

## Why

Every domain writes the ledger while the rebuild reads every domain, so one stats domain sits both under and over everything.

## Done when

The ledger domain uses no other domain's ops, the rebuild sits in the aggregator tier, and the stats and spend suites pass.

## Evidence

Filled at landing: what ran and where its output is.
