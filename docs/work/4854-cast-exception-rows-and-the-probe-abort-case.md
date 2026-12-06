---
kind: work
status: open
updated: 2026-12-06
priority: P3
challenge: D
scores: 1,0,0,1,0
area: tooling
plan: model-facts
---

# Cast exception rows and the probe-abort case from the cast-rule review

## What

P3s from the review of the shared cast-rule work, boarded under the owner's ruling (deja:46c4a72e-b143-4127-90fd-269d7193fc55). (1) The CSS-variable casts in `packages/ui/src/content/theme-scope/theme-scope.tsx` and `packages/ui/src/primitives/message-bubble/message-bubble.tsx` are unneeded: typecheck passes without them. (2) The cast-table reason for `structured-round.ts` calls a second `WireReady` mint brand-transparent, but the function returns a new object as the caller's type; the `role-data/index.ts` row exempts two casts and names only one. (3) The verify case in the lint lane's `sdk-probe-abort.int.test.ts` (under `tests/server/domain/connection/verbs/`) goes red only by a 30 s timeout.

## Why

The rule's exceptions must each carry a true reason, and a test's red should name the defect.

## Done when

The two casts are removed; each cast-table row's reason matches what its site does, or the site is fixed and its row deleted; the verify abort case fails by assertion within a short bound.

## Evidence

Filled at landing: what ran and where its output is.
