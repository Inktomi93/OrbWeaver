---
kind: bug
status: open
updated: 2026-12-14
priority: P2
challenge: C
scores: 1,1,1,0,1
area: chat
plan: inference-flow
---

# The reply failure notice CT matches the turn door that stands a refused tool list down

## What

Five cases in `reply-failure-notice.ct.tsx` fail since 40b7105430: a turn whose offered tool list no route composes now rides without the tools and a `tools_withheld_by_route` notice, so the case that expects an uncomposable failure sees `provider_unknown`.

## Why

The CT still scripts the turn shape from before 5424, so the reply failure notice for a turn no route composes is untested against the real door.

## Done when

Each failing case scripts a turn that is still uncomposable under the current door, or asserts the withheld notice where the turn now rides, and the CT file passes.

## Evidence

Filled at landing: what ran and where its output is.
