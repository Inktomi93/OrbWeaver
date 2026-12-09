---
kind: work
status: open
updated: 2026-12-09
priority: P3
challenge: C
scores: 1,0,1,1,0
area: inference
plan: model-facts
---

# The agent-sdk resume fold is tested, and its lineage comment and a scrub test's copied cap are fixed

## What

From `reports/code-reviewer/2026-12-08-inference-cleanup-steps-5-7-fixes.md`: add cases that kill the surviving `foldRuns` mutants in `packages/inference/src/backends/agent-sdk/session/frames.ts`, chiefly an edited later row inside a folded run resuming a stale session, the user joiner and the empty-part filter (F2); correct the comment that says the lineage id and the match verdict never disagree (F1); read the sanitizer's message cap from its home instead of the copied `MESSAGE_CAP` in `tests/inference/backends/http/error-body-scrub.test.ts` (F3); rename the "Max context" control name in the warning at `translate.ts` or confirm with a ux-reviewer pass that no user sees it (F4).

## Why

The fold that gates resume has no failing test for an edited run, a comment states a guarantee the code no longer keeps, and a copied cap lets the scrub test pass with no scrub if the cap moves.

## Done when

`pnpm test:mutation` on the fold leaves no surviving mutant that resumes a changed history, the comment matches the code, the scrub test reads the real cap, and the warning names no preset control.

## Evidence

Filled at landing: what ran and where its output is.
