---
kind: tooling
status: open
updated: 2026-12-14
priority: P2
challenge: B
scores: 2,1,1,1,1
area: tooling
blocked: on 5505
plan: unwired-tool
---

# Unwired creates JS nodes only for the node kinds a pass reads

## What

Evidence in `reports/scout/2026-12-14-peer-loadwise.md` (deja:97933d8c-900f-4f62-977c-25fff656bf66). Borrow from loadwise: clone `https://github.com/loadwise-dev/loadwise` with `--depth 1` into scratch, read only. Read the preorder node-table scan in `lib/performance/engine/native-checker.ts` (the code that walks the SDK's node index table and creates node objects only for wanted kinds) and the file-level batching on first touch in the same file. Their measurement: JS node objects fell from 8.15M to 3.31M and peak memory by about a third. In ours, the run heartbeat reports `nodes materialized` and `fetched program nodes` (`tooling/src/unwired/engine/watch.ts`); find where source files and nodes are fetched and materialized in `tooling/src/unwired/engine/native.ts`, and walk the node table by kind instead of materializing whole trees.

## Why

The real-tree run holds a 19 to 21 GB Node heap, and a node object nobody reads costs memory and collector time on every pass.

## Done when

The real-tree run reports materialized nodes and peak heap before and after, with both lower, and the unwired suites pass unchanged.

## Evidence

Filled at landing: what ran and where its output is.
