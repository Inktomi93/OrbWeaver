---
kind: work
status: open
updated: 2026-11-29
priority: P2
challenge: C
area: buddy
plan: buddy
---

# A buddy backup carries its memories, drafts, chat entries and limits

## What

Add backup parts for `buddy_memories` with consent state, `buddy_drafts`, `buddy_chat_entries`, `buddy_session_limits` and the main database's `buddy_project_limits`, under the same same-owner rules as the other buddy parts.

## Why

The buddy restore was built before those tables existed, so a restored buddy loses its memory and limits.

## Done when

A same-owner round trip reads back every row of those tables, and a foreign-owner file writes none of them.

## Evidence

Filled at landing: what ran and where its output is.
