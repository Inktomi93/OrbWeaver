---
kind: work
status: open
updated: 2026-12-06
priority: P3
challenge: C
scores: 1,1,0,1,1
area: settings
plan: model-facts
---

# Settings import notes name each skipped setting by its label

## What

A settings backup restore names each skipped or kept setting in its notes by a dotted path such as `settings.chat.autoSwipe` (deja:46c4a72e-b143-4127-90fd-269d7193fc55), because setting labels live only in the client registry (`configSettingLabel` in `packages/client/src/state/config-group-registry.ts`) and the server cannot import it.

## Why

A user reading a restore note cannot map a dotted path to the setting they see.

## Done when

The restore result carries the path as data and the client renders each note with the setting's label from the registry, with a CT; or the labels move to a shared home both sides read.

## Evidence

Filled at landing: what ran and where its output is.
