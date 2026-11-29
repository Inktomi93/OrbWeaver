---
kind: bug
status: doing
updated: 2026-11-29
priority: P3
challenge: D
area: stats
lane: claude-b
plan: unwired-code
---

# Persona breakdown rows label same-named personas apart

## What

The persona Breakdown rows in the analytics tab print the bare `persona.name` beside the bars that now disambiguate by id.

## Why

Two personas with one name read alike in the same tab whose bars tell them apart.

## Done when

The breakdown rows use the same id-based labels as the persona bars, with a test asserting literal labels for two same-named personas.

## Evidence

Filled at landing: what ran and where its output is.
