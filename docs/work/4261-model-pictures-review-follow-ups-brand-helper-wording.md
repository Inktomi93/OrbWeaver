---
kind: work
status: doing
updated: 2026-11-29
priority: P3
challenge: C
area: imagery
lane: wt/agent-a99deab098b100b12
plan: unwired-code
---

# Model pictures review follow-ups: brand helper wording and the reply-picture throw

## What

Say in the `HostOwnedAssetId` doc comment (`packages/kit/src/ids/index.ts`), `Spine-Identity-and-Auth.md` and the brand law in `Spine-TypeScript-and-Patterns.md` that a generic `<T>(value: unknown): value is T` helper can still mint the brand, as the docs already say for room tokens; close the impossible case in `refuseReplyPictures` (`packages/server/src/domain/chat/engine/engine.ts`) with a type instead of a runtime throw.

## Why

The docs now claim the lint rule covers every mint, which a generic predicate helper breaks; and a runtime throw on an impossible case would fire after the picture was paid for.

## Done when

The three docs name the generic-helper gap, and `refuseReplyPictures` has no runtime throw because its input type rules the case out, with typecheck and the imagery suites green.

## Evidence

Filled at landing: what ran and where its output is.
