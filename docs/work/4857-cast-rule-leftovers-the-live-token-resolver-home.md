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

# Cast-rule leftovers: the live-token-resolver home row and the dead property check

## What

P3s from the cast-rule review (deja:46c4a72e-b143-4127-90fd-269d7193fc55): `packages/ui/src/lib/live-token-resolver.ts` keeps a double cast through `globalThis` that the rule's `Reflect.get` stand-in form avoids, and its text-keyed home row exempts any such cast in that file; `isSpelledLiteral`'s property-value check in `tooling/src/eslint/unsafe-cast.ts` never changes a verdict.

## Why

An exemption broader than its site and a check that decides nothing both hide future casts.

## Done when

The resolver reads through the stand-in form and its home row is deleted; the property-value check is either given a case it decides or removed.

## Evidence

Filled at landing: what ran and where its output is.
