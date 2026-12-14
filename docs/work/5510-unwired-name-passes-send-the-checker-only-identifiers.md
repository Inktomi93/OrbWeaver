---
kind: tooling
status: open
updated: 2026-12-14
priority: P2
challenge: B
scores: 2,2,1,1,1
area: tooling
blocked: on 5514
plan: unwired-tool
---

# Unwired name passes send the checker only identifiers whose name can reach a target

## What

Evidence in `reports/scout/2026-12-14-peer-deadset-fallow.md` (deja:97933d8c-900f-4f62-977c-25fff656bf66). Borrow from fallow: clone `https://github.com/fallow-rs/fallow` with `--depth 1` into scratch, read only; its default backend is TypeScript 7.0, so take the idea, not the request code. Read `tools/type-aware-sidecar/src/reference-names.mjs` (the name set: target names plus default, closed over import, alias and re-export names, every identifier kept in JS files) and `scanSymbolUseFile` in `tools/type-aware-sidecar/src/semantic.mjs` (one array of matching identifiers per file to the checker). Also read deadset-ts (`https://github.com/cplieger/deadset-ts`): `emitFile` in `src/references/sources.ts` merges every source's wanted nodes per file into one deduped batch. In ours, the name passes `resolvedNames`, `names.bindingReads` and `names.bareReads` (`tooling/src/unwired/engine/`) are among the slowest in the run log; measure how many identifiers each sends, and send only those whose name can reach a declaration the pass judges.

## Why

A pass that resolves every identifier in the tree spends most of its questions on names that cannot change any answer.

## Done when

Each name pass reports identifiers sent before and after on a real slice, the unwired suites pass unchanged, and a planted alias chain and default import still resolve.

## Evidence

Filled at landing: what ran and where its output is.
