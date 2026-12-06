---
kind: bug
status: open
updated: 2026-12-06
priority: P1
challenge: S
scores: 2,2,3,3,2
area: stats
plan: model-facts
---

# A left-scope room's spend row survives admission when the ledger's estimated flag predates 0049

## What

`packages/server/src/domain/stats/persistence/retire-canon.ts:376` keys the left-scope row identity on `eq(spendLedger.estimated, spend.estimated)`. `0049_stats-estimated-cost.sql:5` adds that column `DEFAULT false NOT NULL` with no backfill, so a room that left scope before the migration holds `estimated=false` while its variants carried `costProvenance='estimated'`; admission re-derives `estimated=true` (`rebuild-rollups.ts:744,762`), the subquery matches nothing, and the stale row survives. Live rollups stay right because spend is not re-added on admission (`retire-canon.ts:297-299`), but the next Recompute folds the re-admitted canon plus that row (`rebuild-from-canon.ts:288-292`) and inflates owner, daily and model spend permanently.

## Why

It double-counts money, and it is invisible until a Recompute, so the only symptom a user sees is a wrong total with no event behind it. The existing invariant case cannot see it because its fixture writes `estimated` on both sides.

## Done when

The identity is the fact tuple without `estimated` (the file's own argument at :358 still holds: equal cost, time, model, notional is one sample), a case seeds a left-scope row with `estimated=false` beside an admission whose kept sample re-derives `true` and proves the row is gone, and a Recompute over that library shows the room's spend once.

## Evidence

Filled at landing: what ran and where its output is.
