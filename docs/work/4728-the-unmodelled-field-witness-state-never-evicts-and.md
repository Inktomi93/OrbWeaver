---
kind: bug
status: open
updated: 2026-12-04
priority: P3
challenge: C
scores: 1,0,1,1,0
area: inference
plan: model-facts
---

# The unmodelled-field witness state never evicts, and the vendor names its keys

## What

`loggedWitnesses` in `backends/openai-compat/raw-tap.ts` is one set per backend for the process lifetime, and the per-turn warning list has no cap; the keys come from vendor bytes. Bound both. Source: `reports/code-reviewer/2026-12-04-model-facts-fix-train.md`.

## Why

A vendor that varies its key names grows the set without limit on a long-lived server.

## Done when

The log-once set and the per-turn list are bounded with a stated limit, and a case feeding many distinct keys stays within it.

## Evidence

Filled at landing: what ran and where its output is.
