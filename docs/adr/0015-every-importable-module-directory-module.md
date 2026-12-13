---
kind: adr
status: active
updated: 2026-12-04
---

# Every importable module is a directory module

## Context

Not recorded in the ledger row.

## Decision

Uniform directory-modules: every importable module is a directory with `index.ts`; internals are flat + relative-imported. The app packages use the identical `exports`/`imports` maps (`"./*": "./src/*/index.ts"`, `"#*"` likewise, `"."` → `"./src/index.ts"`). Two bounded exceptions preserve deliberate package shapes: `@orb/ui` uses an explicit per-subpath `exports` map for its nested `primitives/`/`charts/`/`content/` tree — every target is still a directory `index.ts` front door; and `@orb/inference` exposes only `.`, so `src/index.ts` is its one root file. Inference types live in `src/contract/`, and the door forwards the injected port types from `src/contract/runtime.ts` like every other door type; no second root module re-exports them. Dep-cruiser rule `inference-area-classified` refuses an import of any inference file outside an area `INFERENCE_TIERS` in `tooling/src/floor/shared-facts/inference-tiers.ts` lists and outside `src/index.ts`, so an imported loose root module fails `pnpm depcruise`; `pnpm knip` reports one nothing imports, because the inference workspace in `knip.ts` takes the exports map's door as its only entry. A third exception is **ruled, not widened by analogy**: in the rebuilt inference package `plan/` is a grouping directory, so one axis is one file and a caller names the planner it needs, rather than a barrel that becomes a hand-kept list of planners. Constraint: Node `exports` wildcards resolve ONE template with no flat→dir fallback, so an unruled mixed flat/dir layout forces exception lists that rot — never widen an exception except by an explicit ruling with its reason, as above.

## Consequences

Not recorded in the ledger row.

## Alternatives rejected

Not recorded in the ledger row.
