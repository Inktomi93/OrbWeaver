---
kind: work
status: open
updated: 2026-12-14
priority: P2
challenge: B
scores: 3,1,1,1,2
area: client
plan: package-and-domain-layering
---

# Client feature definitions sit above the slice's components

## What

Move each feature's registered definitions (`lib/*-{section,modal,group,chrome,mode,collection}.tsx` and contributor sources) out of `lib/` into a top `definitions/` bucket by codemod; update `packages/client/src/features/README.md`, the lockdown table and `tests/client/feature-layout.suite.test.ts`. Then generate the slice order from a client feature table, lowest first: `lib`, `hooks`, `components`, `surfaces`, `anchors`, `definitions`, `index.ts` (cake lane recommendation, taken by the orchestrator under the owner's delegated rulings; deja:97933d8c-900f-4f62-977c-25fff656bf66). Evidence: `reports/code-reviewer/2026-12-09-dependency-layering-audit.md`, B4, and the cake lane's `cbcake-dependency-cake.md`.

## Why

`lib/` is both the slice floor and its top, so every feature slice has a folder cycle and no readable internal order.

## Done when

No feature slice has a folder cycle, and the bucket rules generated from the table are on at zero and refuse a planted upward edge.

## Evidence

Filled at landing: what ran and where its output is.
