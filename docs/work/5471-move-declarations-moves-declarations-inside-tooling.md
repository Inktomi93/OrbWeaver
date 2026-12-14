---
kind: tooling
status: doing
updated: 2026-12-14
priority: P2
challenge: C
scores: 1,1,1,1,1
area: tooling
lane: wt/agent-a5c59b312143b0ec1
plan: unwired-code
---

# move-declarations moves declarations inside tooling

## What

Teach the move-declarations import speller the tooling package's rule: `tooling/src` is one package with no exports map, so a moved declaration and its importers take relative specifiers. Add fixtures for a tooling-to-tooling move and a `tests/tooling` importer.

## Why

The codemod refuses every row whose declaration imports a module under `tooling/` as `unspellable-import`, so the unwired split of its session and question runners was done by hand script.

## Done when

Rerunning the split's plan over its parent commit applies with no refusals and the result typechecks.

## Evidence

Filled at landing: what ran and where its output is.
