---
kind: work
status: open
updated: 2026-12-10
priority: P3
challenge: C
scores: 1,1,0,1,0
area: inference
plan: model-facts
---

# Inference tests from the two-day review catch the defects they name

## What

Fix the inference test findings in `reports/code-reviewer/2026-12-10-two-day-inference.md`: the turn-steps regex in `tests/tooling/inference-turn-steps.test.ts` accepts a commented-out call; `gaveUpPick` in `tests/inference/route/route-choice.int.test.ts` copies the production tie rule; a tie case in `native-wire-route.int.test.ts` feeds clamp levels production never makes; the decode step in `capped-body.ts` has no test that fails without it; new tests copy literals (`is_sleeping`, the reply-notice detail id, the v8 schema number); a terminal-tools turn on an openai or lm-studio row reports thinking off while the wire sends nothing (`reasoning.ts`).

## Why

The review planted breaks and these tests stayed green, so they prove nothing about the code they name.

## Done when

Each listed test turns red on the planted break the report names, copied literals come from their production constants, and the terminal-tools readout matches what the wire sends.

## Evidence

Filled at landing: what ran and where its output is.
