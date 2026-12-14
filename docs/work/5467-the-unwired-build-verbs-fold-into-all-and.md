---
kind: tooling
status: doing
updated: 2026-12-14
priority: P1
challenge: B
scores: 2,1,1,1,2
area: tooling
lane: wt/agent-a3320e80833efcaef
plan: unwired-code
---

# The unwired build verbs fold into all and the side verbs reuse its one build

## What

Move the `graph` verb's build flags (`--dump`, `--from`, `--why`, `--trace`, `--ablate`, `--files`, `--heartbeat`) onto `pnpm unwired all`, delete the standalone `graph`, `graph-css`, `codes` and `graph-dom` verbs whose scans `all` already runs, and make `graph-census`, `graph-verify`, `graph-trial`, `graph-sites` and `graph-worlds-check` run on the shared build or an `all --dump` instead of building the graph again.

## Why

Each standalone verb builds the whole graph again for a scan `all` already runs, so a question costs a full build, and two verbs can answer the same scan from builds that drift apart.

## Done when

`pnpm unwired --help` lists no build verb that duplicates an `all` scan, `all` takes every flag those verbs took, each side verb reports zero compiler build rounds of its own when given the shared build, and the unwired suites pass.

## Evidence

Filled at landing: what ran and where its output is.
