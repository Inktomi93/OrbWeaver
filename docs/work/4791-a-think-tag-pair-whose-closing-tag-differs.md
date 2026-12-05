---
kind: bug
status: open
updated: 2026-12-05
priority: P3
challenge: C
scores: 1,1,0,1,1
area: inference
plan: model-facts
---

# A think-tag pair whose closing tag differs from its opening gets no stream-time split

## What

`tagNameOf` in `backends/openai-compat/think-tags.ts` passes a preset's delimiter pair to `extractReasoningMiddleware` only when it can, and an XML-shaped pair whose closing tag does not match its opening falls to the post-hoc split, so its reasoning streams as text until the reply ends. Pass any non-empty distinct pair through the literal-delimiter form the SDK takes. Source: the re-mine report.

## Why

Reasoning that streams into the visible reply until the end reads as the model talking to itself.

## Done when

A case streams a mismatched XML-shaped pair and asserts the reasoning deltas arrive as reasoning during the stream.

## Evidence

Filled at landing: what ran and where its output is.
