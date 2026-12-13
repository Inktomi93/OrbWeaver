---
kind: work
status: open
updated: 2026-12-13
priority: P2
challenge: A
scores: 2,1,2,2,2
area: stats
plan: package-and-domain-layering
---

# Stats writes the spend rollups only through statements spend builds

## What

After the 5188 split, stats' rebuild, retirement, admission, retained-chat settle and census shift still write the rollup, timeline and ledger tables that spend owns. That is about 19 statements, roughly 8 of them with chat-table subqueries. Per D337, the owner builds the statements and the caller joins them to its batch. So spend provides statement-building ops for each write, and stats batches them. Stats' reads of foreign tables stay direct, under Tier-1-DB pattern 3. Sized by the cb-p23-splits lane at 10 to 12 new spend ops, with D337 rows and around 500 changed lines.

## Why

A domain writes only the tables it owns, or through statements their owner builds (Tier-1-DB pattern 1, D337). Stats writing spend's tables directly hides an ownership edge that no tool checks.

## Done when

No file under `packages/server/src/domain/stats` imports a spend-owned schema table for a write. Each retire, admit and settle path has a red-first case that stays atomic inside its joint batch, and the ledger suites pass.

## Evidence

Filled at landing: what ran and where its output is.
