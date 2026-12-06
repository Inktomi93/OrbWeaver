---
kind: work
status: open
updated: 2026-12-06
priority: P3
challenge: D
scores: 1,0,0,1,0
area: preset
plan: model-facts
---

# Preset control registry leftovers: stale entries, the effort guard name and a hand-built capability

## What

P3s from the preset registry review (deja:46c4a72e-b143-4127-90fd-269d7193fc55). A stale chat-scoped `ours` entry in the new preset controls registry (`controls.ts` in contracts' preset area) compiles though its header says every entry is checked against `UserIntent`; a private `isEffortLevel` in `packages/inference/src/backends/wire/applied-effort.ts` guards the intent effort levels under the same name as the model-set guard in the OpenRouter catalog reader; the registry's contract test builds a `GenerationCapability` by hand instead of `makeGenerationCapability`.

## Why

A stale entry the type allows and two guards under one name invite the drift the registry exists to stop.

## Done when

A stale registry entry of any kind fails `tsc`; the two effort guards carry distinct names that say which set each checks; the registry test builds its capability through the testkit builder.

## Evidence

Filled at landing: what ran and where its output is.
