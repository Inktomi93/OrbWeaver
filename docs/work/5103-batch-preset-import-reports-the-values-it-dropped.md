---
kind: bug
status: doing
updated: 2026-12-08
priority: P3
challenge: C
scores: 1,1,1,1,1
area: server
lane: wt/agent-ae325f8b8950396ab
plan: custom-endpoints
---

# Batch preset import reports the values it dropped

## What

5100 made the single-file preset preview and import list each over-bound server-parameter value they drop, as `leftOut` notes. The batch op `ImportPresets` returns no per-file notes, so a batch import drops those values with no word to the user. Carry each file's `leftOut` notes into the batch outcome. See `reports/lanes/2026-12-08-cb-w5b-5097-5100.md`.

## Why

The ruling for 5100 is drop with a note, never silently.

## Done when

A batch import that holds one over-bound value reports it for that file, proved red first through the batch op.

## Evidence

Filled at landing: what ran and where its output is.
