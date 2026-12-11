---
kind: work
status: open
updated: 2026-12-11
priority: P2
challenge: B
scores: 3,1,1,1,2
area: client
plan: package-and-domain-layering
---

# Client feature definitions sit above the slice's components

## What

Move each feature's registered definitions (`lib/*-{section,modal,group,chrome,mode,collection}.tsx` and contributor sources) out of `lib/` into a top bucket by codemod; update `packages/client/src/features/README.md`, the lockdown table and `tests/client/feature-layout.suite.test.ts`; add rules that `lib/` is the slice floor and hooks sit below components. Evidence: `reports/code-reviewer/2026-12-09-dependency-layering-audit.md`, B4.

## Why

`lib/` is both the slice floor and its top, so every feature slice has a folder cycle and no readable internal order.

## Done when

No feature slice has a folder cycle, and both rules pass at zero.

## Evidence

Filled at landing: what ran and where its output is.
