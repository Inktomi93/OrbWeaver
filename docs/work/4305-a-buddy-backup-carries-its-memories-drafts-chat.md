---
kind: work
status: open
updated: 2026-12-01
priority: P2
challenge: B
scores: 2,1,2,1,0
area: buddy
plan: buddy
---

# A buddy backup carries its memories, drafts, chat entries and limits

## What

Add backup parts for the main database's `buddies` companion row (name, temperament, pet, stats, bond, mood, memory switch) and for `buddy_memories` with consent state, `buddy_memory_calls`, `buddy_drafts`, `buddy_chat_entries` and `buddy_session_limits`, matched to their owner through `matchRecordedAccount` like the other buddy parts.

## Why

The buddy restore was built before the companion and those tables existed, so a restored buddy loses its companion, memory and limits.

## Done when

A same-owner round trip reads back every row of those tables, and a foreign-owner file writes none of them.

## Evidence

Filled at landing: what ran and where its output is.
