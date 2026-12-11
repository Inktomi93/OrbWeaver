---
kind: tooling
status: open
updated: 2026-12-11
priority: P3
challenge: C
scores: 1,1,0,1,1
area: tooling
---

# Every tooling suite resolves config for real paths through the tracked-file check

## What

About forty-five tooling suites beyond the ones 5277 covers resolve ESLint or Biome config for paths outside `scopePath`. Route each real-path read through `scopePath` or `trackedFile` under `tests/tooling/`, keep probe paths on the probe convention, and make `eslint-policy-configuration` fast enough to join `repo-integrity` in `lefthook.yml`.

## Why

A moved real file still leaves a vacuous config read in those suites, and the policy-configuration suite stays out of pre-push at its current runtime. From the tl7 lane report (deja:bf25abe9-2547-406e-bdac-86038ecedfb0).

## Done when

No tooling suite resolves config for a hand-typed real path, a moved file fails loudly, and the policy-configuration suite runs in `repo-integrity`.

## Evidence

Filled at landing: what ran and where its output is.
