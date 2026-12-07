---
kind: work
status: open
updated: 2026-12-07
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
plan: custom-endpoints
---

# Ollama and KoboldCpp state their own sampler spellings

## What

5069 gave servers per-knob sampler records: off value, default-off, whole-context value, format, scale and suggested range. Two rows are still missing data:

- Ollama has no records.
- KoboldCpp's curated default-off flags assume stock launch flags. A server started with `--gendefaults` changes its own defaults, so the curated flags are wrong for it.

Record Ollama's spellings from its source. For KoboldCpp, either read the effective defaults from the server or state the flags as suggestions a connection can override.

## Why

Found by the 5069 lane. A missing or wrong record sends a knob in the wrong spelling, or omits it when the server's default is on.

## Done when

An Ollama turn sends each knob in Ollama's own spelling. A KoboldCpp connection that states different defaults sends off values by its own statement. Both are proved red first.

## Evidence

Filled at landing: what ran and where its output is.
