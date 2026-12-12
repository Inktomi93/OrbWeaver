---
kind: tooling
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,1,1,1
area: tooling
plan: checked-law
---

# The remaining text-position readers in tooling read structure or record why text is sound

## What

cr28 (5360) moved the doc CLI, prose, glossary, link, snap and law-list readers onto `tooling/src/floor/prose/markdown-structure.ts` and the TS syntax tree, but only skimmed `label-census`, `ui-facts`, the CSS and source readers under `tooling/src/eslint`, and `bug-reports`. Read each and move it to a structural read, or record why its text read is sound, in the inventory form of `reports/lanes/2026-12-12-cr28-line-cites-and-fragile-reads.md`.

## Why

A reader that matches text positions breaks silently on a harmless rewording, as the snap section reader did.

## Done when

Each listed reader has a verdict in the inventory, and each one moved has a case that fails when its target is reshaped.

## Evidence

Filled at landing: what ran and where its output is.
