---
kind: work
status: doing
updated: 2026-11-29
priority: P3
challenge: C
area: embeddings
lane: wt/agent-a99deab098b100b12
plan: unwired-code
---

# Embedding token details are read back or dropped

## What

embeddingBatchObservationSchema.tokenDetails (packages/contracts/src/embeddings/accounting.ts) is copied into embeddingCalls.tokenDetails at usage-write.ts and the column is never read.

## Why

A column copy is used only where the column is read back.

## Done when

A usage view reads the column, or the key and column go with a main-generated migration.

## Evidence

Filled at landing: what ran and where its output is.
