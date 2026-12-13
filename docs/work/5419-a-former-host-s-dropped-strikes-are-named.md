---
kind: bug
status: open
updated: 2026-12-13
priority: P3
challenge: C
scores: 1,0,1,1,0
area: chat
plan: authorization-and-visibility
---

# A former host's dropped strikes are named in the import notes

## What

A former host's strikes are dropped with no note: the strike import refuses them in `packages/server/src/domain/chat/memory/persistence/import-strikes.ts`, and `import-chat-bundle.ts` returns null. That breaks the restoreOverlays contract that a loss is named. It leaks nothing. Found by the security recheck of the cb-authz fix leg.

## Why

The importer is not told that part of their file was skipped.

## Done when

A former-host re-import with strikes returns one note naming the skipped strikes, shown by a case.

## Evidence

Filled at landing: what ran and where its output is.
