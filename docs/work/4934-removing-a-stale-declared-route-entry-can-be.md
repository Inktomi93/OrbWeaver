---
kind: bug
status: open
updated: 2026-12-06
priority: P2
challenge: C
scores: 1,1,1,1,1
area: client
plan: model-facts
---

# Removing a stale declared route entry can be undone and keeps focus

## What

From the batch-2 UX review (`reports/ux-reviewer/2026-12-06-batch2-model-facts.md`, F8): Remove on a stale declared route entry in the connection editor has no undo, drops focus to the document body, and does not list the facts it deletes (`packages/client/src/features/credentials/components/connection-route-field.tsx:99-123`).

## Why

A user removes stored facts with one press, cannot take it back, and loses their place for keyboard and screen-reader use.

## Done when

Remove names the facts it deletes, offers undo through the existing toast-undo pattern, and returns focus to the next entry or the section heading; a CT pins each.

## Evidence

Filled at landing: what ran and where its output is.
