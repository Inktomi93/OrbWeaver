---
kind: bug
status: doing
updated: 2026-12-03
priority: P2
challenge: A
scores: 2,2,2,1,2
area: client
lane: session-events
plan: buddy
---

# A Den opened with no chat never learns that a rule fired

## What

The Den's fire ledger now invalidates from the automation bus, but that bus is per-chat (`automation:<chatId>`) and the Den does not sit inside a chat; `notifyRuleEvent` also returns early for chat-less rules (`packages/server/src/domain/automation/engine/dispatch.ts:121-123`). There is no owner-scoped fires-changed signal on the `user` room, so a cold Den with no chat surface receives nothing live and the tab waits for a remount or a reconnect gap-heal.

## Why

A user who leaves the Den open in the morning should see the familiar's rules fire without touching anything; that is the whole point of the tab. The reconnect heal makes it look fixed in a test that reconnects, which is how this half survived 4606.

## Done when

An owner-scoped fires-changed event reaches the `user` room (or the Den attaches the owner's automation room), and a CT opens the Den alone, with no chat surface, and sees a fire land without a remount or reconnect.

## Evidence

Filled at landing: what ran and where its output is.
