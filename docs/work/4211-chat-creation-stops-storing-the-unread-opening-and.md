---
kind: work
status: doing
updated: 2026-11-29
priority: P3
challenge: C
area: chat
lane: wt/agent-acaa96cd71f7f73a0
plan: unwired-code
---

# Chat creation stops storing the unread opening and the rpg fold head id

## What

start-chat.ts buildCreationMetadata stores ChatMetadata.opening, which nothing reads or shows; and with RpgBusEvent.snapshotId removed, TurnWriteFoldOutcome.headId (rpg contract/service.ts, snapshot-edit.ts, flush.ts reportFold) has no production reader.

## Why

Owner ruling: delete the opening; the chosen greeting is already the first message. A head id nothing reads is the same dead weight.

## Done when

ChatMetadata.opening leaves its type, schema and writer with stored rows still parsing; headId leaves every TurnWriteFoldOutcome variant once the snapshotId removal is on main; tests read production state instead.

## Evidence

Filled at landing: what ran and where its output is.
