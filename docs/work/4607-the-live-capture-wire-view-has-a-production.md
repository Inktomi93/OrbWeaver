---
kind: bug
status: doing
updated: 2026-12-03
priority: P2
challenge: C
scores: 1,1,1,1,1
area: client
lane: capture-platform
---

# The live capture wire view has a production reader

## What

`wireViewOfCapture` in `packages/client/src/components/wire-view-capture.ts` is exported through the components door, and only the test story `tests/client/components/_wire-view-stories.tsx` calls it. Wire the intended production reader that shows a captured provider body, or record the no-use evidence and delete it.

## Why

A member only tests call marks a missing production use. The wire viewer's header describes the capture path, so the feature looks built while no screen shows it.

## Done when

A production surface renders a captured body through `wireViewOfCapture`, with a CT driving that surface, or the export and its story are deleted with the reason recorded.

## Evidence

Filled at landing: what ran and where its output is.
