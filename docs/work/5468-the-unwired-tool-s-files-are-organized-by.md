---
kind: tooling
status: doing
updated: 2026-12-14
priority: P2
challenge: B
scores: 2,1,1,1,2
area: tooling
lane: wt/agent-a3320e80833efcaef
plan: unwired-code
---

# The unwired tool's files are organized by job: engine, scans, questions, ledger, ports, coverage

## What

Move `tooling/src/unwired/` from a flat `graph/` folder and a mixed top level into folders by job: `engine/` (the native bridge, build, resolve, flows, held, state), `scans/<name>/` with one folder per `all` scan (brand-flow as a peer), `questions/` (census, trial, verify, sites, query, worlds-check), `ledger/`, `ports/` and `coverage/`, using the move-declarations and move-module-files codemods, with every import, test path, law cite and orb-guard path repointed in the same change.

## Why

`graph/` holds the build engine, every scan, the graph questions and the output in one flat folder, so the layout hides which code is the shared build and which is a scan, the boundary the one-build rule for verbs depends on.

## Done when

Every unwired file sits in the folder of its job, depcruise holds an engine-never-imports-a-scan rule at zero, the unwired suites pass with byte-identical scan output on the planted trees, and no path cite or import names an old location.

## Evidence

Filled at landing: what ran and where its output is.
