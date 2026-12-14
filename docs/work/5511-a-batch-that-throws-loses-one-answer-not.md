---
kind: tooling
status: open
updated: 2026-12-14
priority: P3
challenge: B
scores: 2,1,1,1,1
area: tooling
blocked: on 5505
plan: unwired-tool
---

# A batch that throws loses one answer, not the batch, and held is judged in two views

## What

Evidence in `reports/scout/2026-12-14-peer-deadset-fallow.md` (deja:97933d8c-900f-4f62-977c-25fff656bf66). Borrow from deadset-ts (`https://github.com/cplieger/deadset-ts`, clone `--depth 1`, read only): `many` in `src/query.ts` splits a batch that panics in half and retries down to one item, so only the item that panics is unanswered; the held judgement in `src/liveness/sweep.ts` judges the graph twice, with and without unanswered and guessed edges, and holds a declaration only when the bare view calls it dead and the full view does not. Compare with ours in `tooling/src/unwired/engine/native.ts` (batch failures) and the held walk under `tooling/src/unwired/`.

## Why

A whole-batch failure on a long run loses many answers for one bad node, and a blanket hold keeps more rows unjudged than the unanswered questions explain.

## Done when

A planted node that makes the checker throw costs exactly one unanswered item in a test, and a planted held case shows a declaration held only by the two-view rule.

## Evidence

Filled at landing: what ran and where its output is.
