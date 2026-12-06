---
kind: bug
status: doing
updated: 2026-12-06
priority: P1
challenge: B
scores: 2,1,2,1,2
area: inference
lane: wt/agent-a63432737a16d9eb4
plan: model-facts
---

# Gemini 4 models think at the effort the user picks and show a thought summary

## What

Add Gemini 4 capability rows: effort mode, levels `low`, `medium` and `high`, plus `xhigh` on `gemini-4-neon` and `gemini-4-hydrogen` only, no `minimal`, thinking mandatory, replay `signed` and `includeThoughts` on. No reasoning row matches `gemini-4-*`, so the family floor `reasoning: { mode: "none" }` wins (`packages/inference/src/capability/sources/curated/google.ts:52-58`, `packages/inference/src/capability/synthesize.ts:125-148`) and `googleSpelling` sends nothing (`packages/inference/src/plan/reasoning.ts:710-711`). Let `GOOGLE_THINKING_LEVEL` send `xhigh` where the cell lists it (`packages/inference/src/contract/compose.ts:115-122` caps it at `high`).

## Why

Live, Gemini 4 thinks at its own default when `thinkingConfig` is absent, so the effort picker does nothing, no thought summary shows, and thinking spends `maxOutputTokens`: `XHIGH` at 8192 and `LOW` at 256 both finished `MAX_TOKENS` with no text. A user with a small response-length cap gets an empty reply. Carbon answers 400 `Thinking level XHIGH is not supported` and `MINIMAL` answers 400 on every Gemini 4 (<https://aistudio.google.com/docs/thinking>, `docs/law/google-gemini-api-surface.md`).

## Done when

A capability test resolves `gemini-4-neon` to effort mode with `xhigh` and `gemini-4-carbon` without it. A wire test through `runGoogleChat` shows `thinkingConfig: { includeThoughts: true, thinkingLevel: "xhigh" }` for Neon, red on the current tree.

## Evidence

Filled at landing: what ran and where its output is.
