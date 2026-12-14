---
kind: tooling
status: open
updated: 2026-12-14
priority: P3
challenge: B
scores: 2,1,1,1,1
area: tooling
plan: unwired-tool
---

# A ledger verdict is flagged for review when the declaration under its key changes

## What

Owner wants rulings that are not re-argued (deja:97933d8c-900f-4f62-977c-25fff656bf66). The ledger in `tooling/src/unwired/ledger/ledger.ts` already keys rows without lines, stamps seen and gone runs, carries a verdict to a moved file, and flags a verdict whose board item closed while its row still reports. It does not notice when the declaration under a key is rewritten, so a `deliberate` or other judged verdict keeps standing over code its reasoning no longer describes. Borrow fallow's declaration edit guard (evidence in `reports/scout/2026-12-14-peer-deadset-fallow.md`; clone `https://github.com/fallow-rs/fallow` with `--depth 1`, read only): store a hash of the declaration's text when a verdict is judged, and on each whole-tree run report a judged row whose current hash differs as needing review, without changing its verdict.

## Why

A ruling should hold until its code changes and be flagged when it does, so nobody re-argues a stable ruling and nobody trusts a stale one.

## Done when

A judged row stores its declaration hash; a planted edit to a judged declaration makes the next whole-tree run list that row as changed while its verdict stays; an unchanged declaration is not listed.

## Evidence

Filled at landing: what ran and where its output is.
