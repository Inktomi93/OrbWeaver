---
kind: work
status: doing
updated: 2026-12-07
priority: P2
challenge: C
scores: 1,1,1,1,1
area: inference
lane: wt/agent-ab2ee561d8b75b516
plan: custom-endpoints
---

# Ollama and KoboldCpp state their own sampler spellings

## What

5069 gave servers per-knob sampler records. When a server states no off spelling, the planner leaves the knob out and the server's default runs. Three rows still lack correct data:

- **Ollama** has no records. A preset's top-k off is now left out there, so Ollama's own default (40) runs instead of off.
- **LM Studio** has no records, with the same effect.
- **KoboldCpp**'s curated default-off flags assume stock launch flags. A server started with `--gendefaults` changes its own defaults.

Fixes:

1. Record the Ollama and LM Studio spellings from their source.
2. For KoboldCpp, read the effective defaults or state the flags as suggestions a connection can override.
3. Wherever an off is left out on a server whose default is not known to be off, carry a `sampling_knob_dropped` warning, so the user learns their off did not reach the server.

## Why

Found by the 5069 lane. A missing or wrong record sends a knob in the wrong spelling, or omits it when the server's default is on.

## Done when

An Ollama turn sends each knob in Ollama's own spelling. A KoboldCpp connection that states different defaults sends off values by its own statement. Both are proved red first.

## Evidence

Filled at landing: what ran and where its output is.
