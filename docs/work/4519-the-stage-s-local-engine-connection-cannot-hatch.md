---
kind: bug
status: doing
updated: 2026-12-02
priority: P2
challenge: A
scores: 2,2,2,2,2
area: tooling
lane: tooling-reds
plan: buddy
---

# The stage's local-engine connection cannot hatch, so the tooling suite is red before a push

## What

`tests/tooling/snap/ops/stage-connection.int.test.ts`'s local case seeds the operator's vLLM row with no stated context window, and the hatch refuses a connection whose window is estimated (`packages/server/src/domain/connection/verbs/bindings.ts:188-205`, the 4433 ruling), so the case that claims the seeded row can hatch the familiar fails with `windowEstimated`. The failure reproduces on a clean worktree at main with none of the snap lane's edits.

## Why

This is one of the three reds in `pnpm test:tools`, which `lefthook.yml:95` runs before a push — so the owner's gate cannot pass while the stage seed disagrees with the hatch's own ruling. It also hides the local lane: anyone replaying a hatch on the stage local row hits the same refusal.

## Done when

The local stage seed states the context window it detected (the same detection a real local connection reads), so the seeded row can hatch; the case passes and the negative case for an estimated window still refuses.

## Evidence

Filled at landing: what ran and where its output is.
