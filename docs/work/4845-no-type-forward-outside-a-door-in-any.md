---
kind: tooling
status: open
updated: 2026-12-05
priority: P2
challenge: B
scores: 2,1,1,1,2
area: tooling
---

# No type forward outside a door in any package

## What

The type-forward selector from 4810 runs on inference; server, client, ui, db and plugin-toolchain still hold `export type ... from` outside a door: most server ones are domain `contract/` files forwarding `@orb/contracts` types plus foundation and infra leaves forwarding their own contract; client `packages/client/src/components/face-strip-fold.ts`, `packages/client/src/data/auth-config.ts` and others; ui chart files; db `packages/db/src/client/wiring.ts`; plugin-toolchain `support-model.ts`. Rule first whether a server domain `contract/` file is a door for an `@orb/contracts` type, then delete or move each forward and widen the selector. Source: `reports/lanes/2026-12-05-lint-and-gate-scope.md`.

## Why

knip cannot see a dead forward, so a forward outside a door hides unused surface (4810).

## Done when

The ruling is recorded; the selector covers every package at zero, with a planted forward red.

## Evidence

Filled at landing: what ran and where its output is.
