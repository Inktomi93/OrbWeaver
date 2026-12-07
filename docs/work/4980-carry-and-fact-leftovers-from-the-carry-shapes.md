---
kind: work
status: open
updated: 2026-12-07
priority: P3
challenge: D
scores: 1,0,0,1,0
area: inference
plan: model-facts
---

# Carry and fact leftovers from the carry, shapes and forward review

## What

From the review of the carry, shapes and forward lanes: no test fails when the tool-batch read gate in `wire-history.ts` is removed; `curated/openai.ts` still cites the OpenAI law doc for a probe record that moved to `openai-api-surface-replies.md`; the two Anthropic tail-system rows keep an evidence date from before their re-measure.

## Why

An untested gate is unproven, a stale cite points readers at the wrong doc, and stale evidence misdates a measured fact.

## Done when

A case goes red with the tool-batch gate removed, the cite names the replies doc, and both rows carry the re-measure's evidence.

## Evidence

Filled at landing: what ran and where its output is.
