---
kind: work
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,1,1,1
area: client
plan: inference-flow
---

# Leaving the connection editor writes queued edits that need no confirm

## What

When the connection editor is hidden or unmounted, its rebuild queue drops every unwritten edit with a counted notice (`reindex-confirm.tsx`, 5340). An edit whose preview says nothing moves, such as a background-switch flip on a chat row, is dropped too. Keep previewing after the editor hides, write each edit that needs no confirm, and drop only those waiting on a confirm. Source: `reports/code-reviewer/2026-12-11-cn15-leg5-review.md` leg 6.

## Why

A change that moves nothing should not be lost because the user clicked another rail section.

## Done when

A shell CT flips the switch on a chat row, hides the section before the preview answers, and finds the flip saved with no drop notice, while a confirm-needing edit is still dropped with its notice.

## Evidence

Filled at landing: what ran and where its output is.
