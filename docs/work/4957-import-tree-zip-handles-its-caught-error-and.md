---
kind: bug
status: open
updated: 2026-12-14
priority: P2
challenge: C
scores: 1,1,1,1,0
area: import
plan: typed-enforcers
---

# Import tree zip handles its caught error, and the settings door's null read is closed by a type

## What

Give the empty catch in `packages/server/src/entry/http/import-tree-zip.ts` that the commit hook flags a handled outcome: rethrow, a named refusal, or a cited reason it is safe. Then find why the `read === null` branch of the user-settings codec in `packages/server/src/domain/settings/codec/user-settings.ts` is never reached in production, and close it with a type or delete it.

## Why

A swallowed error is a banned shortcut (Constitution §1), and an unreachable branch hides which read can actually be null. Both were found by the client lane.

## Done when

The catch names its outcome and has a case, and the null branch is either typed out of existence or has a reaching case.

## Evidence

Filled at landing: what ran and where its output is.
