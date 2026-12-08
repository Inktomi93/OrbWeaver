---
kind: work
status: open
updated: 2026-12-08
priority: P3
challenge: D
scores: 0,0,0,0,1
area: inference
plan: model-facts
---

# Resolve and roles import through their own homes

## What

- `packages/inference/src/resolve/reader-facts.ts:7` `googleModelId` from `packages/inference/src/backends/google/model.ts`: move the Google model-id spelling into `packages/inference/src/contract/`, and import it there from both the resolver and the backend.
- `packages/inference/src/roles/backends.ts:19` `runSideGen` from the folder door: import the side-gen module, and delete `packages/inference/src/roles/index.ts` if nothing outside `roles/` imports it.

## Why

The inference law moves a thing down toward the data, so the resolver reads a backend's spelling from the contract, not from the backend. The `roles/` door has no importer outside its own folder.

## Done when

No module under `resolve/` imports from `backends/`. `roles/` has no door that only its own files use.

## Evidence

Filled at landing: what ran and where its output is.
