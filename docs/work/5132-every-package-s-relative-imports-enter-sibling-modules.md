---
kind: tooling
status: open
updated: 2026-12-14
priority: P2
challenge: A
scores: 3,1,2,1,2
area: tooling
plan: package-and-domain-layering
---

# Every package's relative imports enter sibling modules only through their doors

## What

Extend the door rule that inference enforces to every package, and fold it into policy `package-subpath-crossing`. Owner ruling: imports are locked down nearly everywhere.

- The rule judges `local`, `aliased-subpath-import` and type-only edges. A planted `import type` from a sibling's internal file must be refused. Keep the package root `index.ts` and cross-package workspace imports out of it: dropping the dependency-type filter outright refuses both.
- The rule reads the packages it enforces from one table beside `GROUPING_DIRS` in `tooling/src/floor/shared-facts/module-shapes.ts`. Core-0 §1 points at that table and lists no package, so the law never states more than the table enforces. Each package's step is one table row plus its fixes.
- The first step adds kit and workbench, which have no hits, and moves inference from dep-cruiser rule `inference-sibling-door` into the shared rule. Give default-content, plugin-sdk, plugin-toolchain and showcase-plugins a row, or rule them out of scope with the reason.
- Rule each top-level directory under every package's `src` a grouping directory or a module. Give every module a front door `index.ts`: `client/dev`, `client/routes` and `inference/roles` have none, and the ports census and codemod speller can only refuse or note an import into them.
- Fold dep-cruiser rules `client-feature-front-door` and `domain-feature-front-door` into the shared rule where they say the same thing, and keep only what they add.
- Exempt the server composition root edge by edge, never by a glob under `packages/server/src/entry/`. Each exempt edge gets a row with its reason, as `SUBPATH_LEAF_IMPORTERS` does. Before you exempt a two-way pair (compose and http, compose and boot), move the file that sits on the wrong side.
- Rule first whether client `lib/` is one module or a folder of leaves.
- Fix each other hit with a door export, or by moving code that sits in the wrong module. Add no exception for an existing site.

## Why

Core-0 §1 states that a relative import obeys the same door as an aliased one, so one edge has one verdict whatever its spelling. Only inference enforces it today.

## Done when

The table lists every package or its out-of-scope ruling, every module has a front door, and `pnpm depcruise` passes with the one shared rule. dep-cruiser rules `inference-sibling-door`, `client-feature-front-door` and `domain-feature-front-door` are gone or keep only what the shared rule lacks. A planted type-only sibling import is refused. Core-0 §1 names the table, not a package list or this item.

## Evidence

Filled at landing: what ran and where its output is.
