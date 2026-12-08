---
kind: work
status: open
updated: 2026-12-08
priority: P2
challenge: B
scores: 2,1,1,1,2
area: preset
---

# Remove the quality dial from presets

## What

Owner, on the quality dial as an overlay over effort and temperature: "yesh thats fucking stupid honestly lol" (deja:61275a0a-0c69-4e70-a7df-96caa953232b). Remove `quality` from the preset: `QUALITY_EFFORT` and `QUALITY_SAMPLING` in `packages/contracts/src/preset/index.ts`, the funnel's quality fill in `packages/inference/src/plan/request.ts` and `packages/inference/src/plan/reasoning.ts`, the effective-knob provenance `quality` in `packages/inference/src/resolve/effective-knobs.ts` and `packages/server/src/domain/preset/verbs/resolve-effective.ts`, and the deck's quality cluster in `packages/client/src/features/preset/components/params-deck.tsx` with its models. A numbered migration writes each stored preset's quality as its effort where it states none, and drops the field.

## Why

Quality only fills effort and temperature as defaults, a reasoning model usually drops the temperature half, and on a model without `minimal` its Fast level reports an effort the user never picked.

## Done when

No `quality` field parses in a preset, a preset that stored one carries the mapped effort after the migration, and the Params deck shows Effort as the only reasoning-depth control.

## Evidence

Filled at landing: what ran and where its output is.
