---
kind: work
status: open
updated: 2026-11-29
priority: P3
challenge: C
area: client
plan: unwired-code
---

# Client members the unwired graph proved unread: persona bars, background repairs, view transition argument

## What

Drop personaId from personaBarItems' parameter (`analytics-view-model.ts:326`), drop id from the backgroundRepairs constraint (`packages/client/src/lib/connection-roles.ts:409`), and narrow VtStartArgument to the update callback form (`packages/client/src/lib/view-transition.ts:33`).

## Why

Each member is declared and never read, and no constraint compares it, which the owner ruling calls a finding.

## Done when

Each parameter, constraint and stand-in names only what its body reads, typecheck passes, and the members leave a client-scoped unwired run.

## Evidence

Filled at landing: what ran and where its output is.
