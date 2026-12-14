---
kind: tooling
status: open
updated: 2026-12-14
priority: P3
challenge: C
scores: 1,1,1,1,1
area: tooling
plan: unwired-tool
---

# An optional interface member counts as required only when the interface comes from a dependency or the default lib

## What

From fallow's contract provenance (deja:97933d8c-900f-4f62-977c-25fff656bf66; evidence in `reports/scout/2026-12-14-peer-deadset-fallow.md`; clone `https://github.com/fallow-rs/fallow` with `--depth 1`, read only, and read `tools/type-aware-sidecar/src/heritage-provenance.mjs`). A class member that fills an optional member of an interface declared under `node_modules` or a default lib is a hook a dependency calls, so it is live with no in-tree caller. An optional member of an interface declared in our own code has its callers in the program, so it is judged like any member. Find how unwired's member liveness treats an implemented interface member today, under `tooling/src/unwired/engine/`, and apply that split.

## Why

Keeping every optional contract member live hides dead members of our own interfaces, and dropping dependency hooks would report members a library calls.

## Done when

A planted class filling an optional member of a dependency interface is live with no caller, a planted class filling an optional member of an in-tree interface with no caller is reported, and the unwired suites pass.

## Evidence

Filled at landing: what ran and where its output is.
