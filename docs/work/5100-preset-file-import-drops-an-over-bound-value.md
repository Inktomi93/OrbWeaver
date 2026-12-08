---
kind: bug
status: doing
updated: 2026-12-08
priority: P3
challenge: C
scores: 1,1,1,1,1
area: server
lane: wt/agent-a132ca9d375ba1a2a
plan: custom-endpoints
---

# Preset file import drops an over-bound value with a note

## What

Preset file import is a write door that skips the 5090 bounds. It stores an oversized text value as given. Ruling: the import keeps the rest of the preset, drops each value over a bound, and lists what it dropped in the import report. It never refuses the whole file for one value. See `reports/lanes/2026-12-08-cb-w4g-5078-5090-p3.md`.

## Why

An imported file is foreign input and must not get past the bounds that every other write door enforces. Rejecting a whole preset over one long string would lose the user's other settings.

## Done when

An import case with one over-bound value stores the preset without that value, the import report names it, and a value within bounds still imports. Each case is proved red first through the import verb.

## Evidence

Filled at landing: what ran and where its output is.
