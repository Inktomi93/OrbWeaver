---
kind: bug
status: open
updated: 2026-12-04
priority: P2
challenge: C
scores: 1,0,1,1,1
area: inference
plan: model-facts
---

# An unknown Responses frame type or Google part kind still fails a turn that has content

## What

`backends/openai-compat/responses-dialect.ts` refuses an unknown frame type and `backends/google/frames.ts` refuses an unknown part kind outright, in both inference packages. Under decision 18 as amended they are witnessed with the `unmodelled_wire_field` warning and the turn goes on; the empty-answer backstop refuses only when no content arrived. Source: `reports/code-reviewer/2026-12-04-model-facts-fix-train.md`.

## Why

A vendor adding a frame type or part kind would break every turn on that route, the failure the owner ruled out.

## Done when

An unknown frame type and an unknown Google part kind each complete a turn with content and a named warning, and refuse when the turn has no content, with cases in both packages.

## Evidence

Filled at landing: what ran and where its output is.
