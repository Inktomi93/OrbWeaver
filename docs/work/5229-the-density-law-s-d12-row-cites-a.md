---
kind: work
status: open
updated: 2026-12-11
priority: P3
challenge: C
scores: 0,1,0,2,1
area: ui
---

# The density law's D12 row cites a measured commit that no ref carries anymore

## What

`UI-Density-Law.md` D11/D12 pins its preset-editor font-size census (13px/500 ×28 …) to commit `e51663b49`; `git cat-file -t e51663b49` answers "not a valid object name" and no branch contains it. Every number in the row is unverifiable at HEAD.

## Why

A measured claim whose measurement vanished is archaeology, not law — and the row reads as current fact.

## Done when

Re-measure at HEAD and cite the living commit, or mark the row historical-as-of-a-rewritten-history with its date.

## Evidence

Filled at landing: what ran and where its output is.
