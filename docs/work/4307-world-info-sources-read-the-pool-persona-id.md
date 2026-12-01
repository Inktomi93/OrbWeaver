---
kind: work
status: open
updated: 2026-12-01
priority: P3
challenge: C
scores: 1,2,1,1,0
area: world-info
plan: unwired-code
---

# World info sources read the pool persona id they load

## What

Find the reader that the pool's `personaRows.personaId` was loaded for in `loadWorldInfoSources`, and wire it, or stop selecting the id when no caller needs it.

## Why

Callers of `loadWorldInfoSources` read only the persona name and description, so the loaded id has no reader.

## Done when

The id is read by a production caller with a test, or dropped from the selection with recorded no-use evidence, and the graph row clears.

## Evidence

Filled at landing: what ran and where its output is.
