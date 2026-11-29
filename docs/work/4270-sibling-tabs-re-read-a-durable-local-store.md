---
kind: work
status: doing
updated: 2026-11-29
priority: P3
challenge: B
area: client
lane: wt/agent-a475cc31a5b2a225e
plan: unwired-code
---

# Sibling tabs re-read a durable local store when another tab writes it

## What

Make the durable local store post the `durable-local-written` session-channel message with its `storeName` after a write (`packages/client/src/lib/session-channel.ts`), and make sibling tabs re-read that store when they receive it.

## Why

Owner ruling: the message kind was built to tell other tabs a local store changed; today nothing sends or handles it, so other tabs show stale local state.

## Done when

A two-tab test writes a durable local store in one tab and the other tab shows the new value without a reload, red when the post or the handler is removed, and the graph reports no `SessionMessage.storeName` row.

## Evidence

Filled at landing: what ran and where its output is.
