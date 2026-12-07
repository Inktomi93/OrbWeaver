---
kind: tooling
status: doing
updated: 2026-12-07
priority: P3
challenge: B
scores: 1,1,1,1,2
area: tests
lane: wt/agent-aa43573a3a44711b3
plan: model-facts
---

# A composed test root can run without the bundled Claude runtime

## What

Give the server harness a seam for the host fact that the bundled Claude executable is absent, through `ENV_SEAMS` as a machine fact the parse reads, so a root can boot as a host without the runtime does.

## Why

A host without the runtime is a real production state, yet no root can build it because `availableClaudeExecutable` reads the host; the runtime-missing availability cause, the daemon-list refusal and the dispatcher's missing-backend refusal have no case.

## Done when

A case through `draftCatalogModels`, resolve and the dispatcher on such a root states each refusal, proved red against a plant.

## Evidence

Filled at landing: what ran and where its output is.
