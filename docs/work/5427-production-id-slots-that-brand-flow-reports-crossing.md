---
kind: work
status: doing
updated: 2026-12-14
priority: P3
challenge: C
scores: 1,0,1,1,0
area: types
lane: wt/agent-a7d058fb772a52417
plan: typed-enforcers
---

# Production id slots that brand-flow reports crossing brands take their brand

## What

`pnpm unwired all --lenses=brand-flow,optional-pairs` on main reports four production cross-brand rows, all heuristic, where a branded id reaches a slot typed plain `string`:

- `sessionBuild` in `packages/client/src/features/buddy/lib/den-model.ts` takes `sessionId: string`, and its two callers (`use-den-session.ts`, `den-list-surface.tsx`) pass a `BuddyBranchId`.
- `use-rewrite-decisions.ts` (refinery) compares a plain `runId` with a `RefineryRunId`.
- `packages/inference/src/backends/agent-sdk/session/store.ts` compares a plain `sessionId` with an `AgentSdkSessionId`.

The other cross-brand rows sit in tests and test children.

## Why

Law 4 of `docs/law/Spine-TypeScript-and-Patterns.md` says an id with meaning carries its brand. A plain-string slot lets a wrong-family id compile.

## Done when

Each slot takes its brand: the buddy helper takes `BuddyBranchId`, and the refinery and agent-sdk comparisons compare branded values. A rerun of `pnpm unwired all --lenses=brand-flow,optional-pairs` lists none of the four rows under `crossBrand`.

## Evidence

Filled at landing: what ran and where its output is.
