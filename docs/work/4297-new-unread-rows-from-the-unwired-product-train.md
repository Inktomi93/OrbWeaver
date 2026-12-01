---
kind: bug
status: open
updated: 2026-12-01
priority: P3
challenge: B
scores: 3,2,1,1,0
area: client
plan: unwired-code
---

# New unread rows from the unwired product train get their readers

## What

Wire or justify the three rows the whole-tree graph found after the client, server and infra train merged: `sentPromptSchema.afterHistory.position` (`packages/contracts/src/chat/assemble.ts`), `DurableLocalPersistApi.persist.getOptions.name` (`packages/client/src/state/durable-local.ts`) and `ScopingRow.sqlName` (`packages/db/src/tenancy/index.ts`).

## Why

That train's changes left each member written or declared with no reader.

## Done when

Each member has its intended reader with a test, or is removed with evidence of no product use, and a whole-tree graph reports none of the three.

## Evidence

Filled at landing: what ran and where its output is.
