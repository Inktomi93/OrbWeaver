---
kind: tooling
status: open
updated: 2026-12-11
priority: P2
challenge: B
scores: 2,1,1,1,2
area: tooling
plan: model-facts
---

# Task paths answer a step table like the chat runners

## What

From the pattern mining in `reports/code-reviewer/2026-12-11-inference-pattern-mining.md` (deja:bf25abe9-2547-406e-bdac-86038ecedfb0). Add a `TASK_STEP_TABLE` beside `TURN_STEP_TABLE` in `tooling/src/eslint/inference-turn-steps.ts`: each task path (embed, image embed, rerank, image generation, tokenize, local-light) answers deadline, `providerErrorOf` wrap, capped success body, task headers, clamp and measured cost with its call site or a written skip.

## Why

Task-path sibling divergence was the largest P2 class in the duplication sweep: one task path lacked a step its siblings had, found only by reading every file.

## Done when

- [ ] `tsc` refuses the table until every task path answers every step, and the step test proves each cited call site holds the call.
- [ ] Each skip carries its reason, and no zero cell remains unanswered.

## Evidence

Filled at landing: what ran and where its output is.
