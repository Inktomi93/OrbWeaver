---
kind: bug
status: open
updated: 2026-12-04
priority: P2
challenge: C
scores: 1,1,1,1,1
area: client
plan: model-facts
---

# One page names two different sources for the structured-output fact

## What

On an OpenRouter Opus connection, the explain block says the structured answer came from the model family floor while the Advanced fact row says it is what the server and model report (`connection-capability-fact-model.ts`). Make the row read its source from the same explanation, and check the other rows without an estimate mark for the same disagreement. Review: `reports/ux-reviewer/2026-12-04-model-facts-structured-editor.md` F3.

## Why

The fact model's own ruling is that a row says only what is true; two sources for one value on one page is not.

## Done when

Every Advanced fact row names the same winning source as the explain block for that leaf, with a case on a row whose value comes from the family floor.

## Evidence

Filled at landing: what ran and where its output is.
