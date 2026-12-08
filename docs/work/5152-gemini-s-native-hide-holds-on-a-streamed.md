---
kind: work
status: open
updated: 2026-12-08
priority: P2
challenge: C
scores: 1,1,1,1,0
area: inference
plan: model-facts
---

# Gemini's native hide holds on a streamed turn

## What

Probe a streamed native Gemini turn with `includeThoughts: false` and confirm no thought part comes back, then keep or narrow the hide row in `packages/inference/src/capability/sources/curated/google.ts`. OpenRouter's `exclude` held unstreamed and leaked streamed, and the audit's Gemini probe was unstreamed. Evidence: `reports/ux-reviewer/2026-12-08-effort-clamp-and-display.md`, F1.

## Why

Chat streams, so a hide that holds only unstreamed would show reasoning the user hid.

## Done when

A streamed probe per Gemini family listed in the row shows no thought part, or the row is narrowed to the families that hold.

## Evidence

Filled at landing: what ran and where its output is.
