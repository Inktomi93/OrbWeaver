---
kind: adr
status: active
updated: 2026-12-04
---

# Every importable module is a directory module

## Context

Not recorded in the ledger row.

## Decision

Uniform directory-modules: every importable module is a directory with `index.ts`; internals are flat + relative-imported. The app packages use the identical `exports`/`imports` maps (`"./*": "./src/*/index.ts"`, `"#*"` likewise, `"."` → `"./src/index.ts"`). Two bounded exceptions preserve deliberate package shapes: `@orb/ui` uses an explicit per-subpath `exports` map for its nested `primitives/`/`charts/`/`content/` tree — every target is still a directory `index.ts` front door; and `@orb/inference` exposes only `.` while its exact package-root `src/deps.ts` file is the injected composition seam beside `src/index.ts`. Inference types live in `src/contract/`; `deps.ts` only re-exports the composition contract and does not create a second type home. Nothing currently enforces that inference keeps exactly those two root files: a search for `package-layout` across the tree finds this decision and no rule, test or script, and a loose module at `packages/inference/src/` passes every gate. The consequential case is caught by knip once it reads the entry exports (4678) and by the package-door rules in `.dependency-cruiser.ts`. A third exception is **ruled, not widened by analogy**: in the rebuilt inference package `plan/` is a grouping directory, so one axis is one file and a caller names the planner it needs, rather than a barrel that becomes a hand-kept list of planners. Constraint: Node `exports` wildcards resolve ONE template with no flat→dir fallback, so an unruled mixed flat/dir layout forces exception lists that rot — never widen an exception except by an explicit ruling with its reason, as above.

## Consequences

Not recorded in the ledger row.

## Alternatives rejected

Not recorded in the ledger row.
