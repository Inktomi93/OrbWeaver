---
kind: tooling
status: doing
updated: 2026-12-11
priority: P3
challenge: D
scores: 1,0,0,1,0
area: tooling
lane: wt/agent-a27ae22252c572ab4
plan: model-facts
---

# Two tooling tests point at moved inference code

## What

Found running `pnpm test:tools` on main (deja:bf25abe9-2547-406e-bdac-86038ecedfb0). `tests/tooling/eslint-side-gen-sampling.test.ts:77` expects the side-generation seal on a funnel file the inference sweep moved, so the seal's scope test and its planted-literal case fail. `tests/tooling/biome-naming-convention.int.test.ts` lists naming exceptions and now sees a second one in `packages/inference/src/backends/agent-sdk/session/frames.ts`. Repoint the seal at the code that now folds side-generation, and judge the new naming site.

## Why

Both fail on main, so the side-generation sampling seal may no longer guard the code it exists for.

## Done when

- [ ] Both suites pass on main, the seal covers the current fold code with its planted literal refused, and the naming site is fixed or its exception recorded with the reason.
- [ ] The side-generation seal finds its files from the functions they declare, and every non-probe scope path in the level-scope suites goes through the tracked-file check, so a moved file fails loudly.
- [ ] The scope suites this item touched run in the `repo-integrity` set in `lefthook.yml`. The five suites still on hand-typed paths move to 5277.

## Evidence

Filled at landing: what ran and where its output is.
