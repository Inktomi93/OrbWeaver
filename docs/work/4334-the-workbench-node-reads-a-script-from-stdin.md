---
kind: bug
status: open
updated: 2026-11-30
priority: P2
challenge: C
area: buddy
plan: buddy
---

# The workbench node reads a script from stdin with a dash

## What

Make `node -` and `js -` in the workbench read the script from standard input.

## Why

The getting-started skill promises stdin, the model used `node - <<EOF`, and the workbench read the dash as a path.

## Done when

`node -` and `js -` run a script from stdin, red-first in the workbench suite.

## Evidence

Filled at landing: what ran and where its output is.
