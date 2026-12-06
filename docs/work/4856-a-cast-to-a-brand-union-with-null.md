---
kind: bug
status: open
updated: 2026-12-06
priority: P2
challenge: C
scores: 1,1,1,1,0
area: tooling
plan: model-facts
---

# A cast to a brand union with null or undefined skips the mint check

## What

From the cast-rule review (deja:46c4a72e-b143-4127-90fd-269d7193fc55): `X as Brand | undefined` and `X as Brand | null` pass the brand-mint check on every path, before and after the shared stand-in work. Live sites: `packages/client/src/state/durable-local.ts` reads `getItem(...) as UserId | null` twice.

## Why

A brand minted by a cast outside its mint home skips the validation the brand exists to carry.

## Done when

The unsafe-cast rule refuses a cast to a brand union with null or undefined outside a mint home, with planted cases; the durable-local sites mint through the brand's factory.

## Evidence

Filled at landing: what ran and where its output is.
