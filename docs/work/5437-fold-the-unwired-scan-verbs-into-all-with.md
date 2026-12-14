---
kind: tooling
status: doing
updated: 2026-12-14
priority: P2
challenge: B
scores: 2,1,1,1,1
area: tooling
lane: wt/agent-a5c59b312143b0ec1
---

# Fold the unwired scan verbs into all with a scan list

## What

Owner ruling: the separate `pnpm unwired <scan>` verbs fold into `pnpm unwired all` with a `--lenses=<list>` flag that names the scans to run on the shared build. `pnpm brand-flow` stays as an alias. The CLI keeps the verbs that are not scans.

## Why

Every scan already rides the shared session, so each separate verb is a second door to the same build. One door keeps the CLI and its docs smaller.

## Done when

`pnpm unwired all --lenses=<names>` runs exactly the named scans on one build; the per-scan verbs are gone from the CLI, its help and the docs and skills that cite them; `pnpm brand-flow` still runs; the unwired tooling suite passes.

## Evidence

Filled at landing: what ran and where its output is.
