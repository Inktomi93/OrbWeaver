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
- Restore the `roles` front door. `INFERENCE_TIERS` declares `roles` a directory module, but commit b4b8b0e4fd deleted its `index.ts` as a door only its own folder used, because the package root reached past it into its files. Route the package root through the door rather than deleting it.
- Make the shape table describe client as it is. `client/dev` is a folder of modules, each with its own door, that only `main.tsx` reaches (dep-cruiser rule `client-composition-tier-door-only`), and `client/routes` is the router composition root whose door is `router.tsx` (dep-cruiser rule `client-compose-door-only`). The table lists only `features` for client, so the tools read both as doorless modules. Rule each one a grouping directory or a named composition door.
- Rule each other top-level directory under every package's `src` a grouping directory or a module, and give every module a front door `index.ts`.
- Fold dep-cruiser rules `client-feature-front-door` and `domain-feature-front-door` into the shared rule where they say the same thing, and keep only what they add.
- Exempt the server composition root edge by edge, never by a glob under `packages/server/src/entry/`. Each exempt edge gets a row with its reason, as `SUBPATH_LEAF_IMPORTERS` does. Before you exempt a two-way pair (compose and http, compose and boot), move the file that sits on the wrong side.
- Rule first whether client `lib/` is one module or a folder of leaves.
- Fix each other hit with a door export, or by moving code that sits in the wrong module. Add no exception for an existing site.

## Why

Core-0 §1 states that a relative import obeys the same door as an aliased one, so one edge has one verdict whatever its spelling. Only inference enforces it today.

## Done when

The table lists every package or its out-of-scope ruling, every module has a front door, and `pnpm depcruise` passes with the one shared rule, which also judges each package's root `index.ts` reaching into a module. A check refuses a module the tables declare that has no `index.ts`, and goes red when a door is deleted. dep-cruiser rules `inference-sibling-door`, `client-feature-front-door` and `domain-feature-front-door` are gone or keep only what the shared rule lacks. A planted type-only sibling import is refused. Core-0 §1 names the table, not a package list or this item.

## Evidence

Filled at landing: what ran and where its output is.
