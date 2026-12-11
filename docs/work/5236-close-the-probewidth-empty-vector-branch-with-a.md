---
kind: work
status: doing
updated: 2026-12-11
priority: P3
challenge: C
scores: 1,1,1,1,0
area: embeddings
lane: wt/agent-afb32c4d734c56970
plan: model-facts
---

# Close the probeWidth empty-vector branch with a type or delete it

## What

Decide the empty-vector branch in `packages/server/src/domain/embeddings/persistence/generation.ts` `probeWidth`: close it with a type if no backend can return an empty vector for non-empty probe text, else test the backend that can; fix the stale `@subject` line in `width-probe-failure.int.test.ts`.

## Why

The branch has no test and no backend found that reaches it, so it sits as unproven dead code.

## Done when

The branch is gone behind a type, or a test reaches it through a real backend reply.

## Evidence

Filled at landing: what ran and where its output is.
