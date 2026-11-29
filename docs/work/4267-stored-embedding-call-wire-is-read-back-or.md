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

# Stored embedding call wire is read back or dropped

## What

Resolve `embedding_calls.wire` and `EmbeddingInvocationContext.wire` (`packages/contracts/src/embeddings/accounting.ts`): stored and never read back; give it a reader such as the embeddings stats view, or drop the member and the column with a numbered migration. 4225 covers the token details beside it; take both in one lane.

## Why

The unwired graph reports the member as stored with no reader.

## Done when

Either a production read of the stored wire exists with a test, or the member and column are gone with a migration, and the graph reports no row.

## Evidence

Filled at landing: what ran and where its output is.
