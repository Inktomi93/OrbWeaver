---
kind: work
status: open
updated: 2026-12-09
priority: P3
challenge: C
scores: 1,0,0,1,1
area: inference
plan: model-facts
---

# Inference cleanup steps 5 to 7 review P3s: untested warm branch, stale comments and one re-listed table

## What

From `reports/code-reviewer/2026-12-08-inference-cleanup-steps-5-7.md`: test the facts warm's contained branch and its warn line in `packages/inference/src/resolve/fact-warm.ts` and fix its unparsable doc sentence; test the rollback message in `packages/db/src/client/driver/client.ts`; read `OUTPUT_CAP_BODY_KEY` from `OUTPUT_CAP_FIELDS` instead of re-listing it; list or remove the thread-message cast in the plugin host's `worker-runtime.ts`; drop the two comments that say the replay peels `responseBody` (`openai-compat/chat.ts`, `anthropic-messages/chat.ts`); reword the `SessionArm.roleFloor` doc without banned slang; add a server test for an agent-sdk verify with no init frame.

## Why

Surviving mutants, comments that describe removed behaviour, and a re-listed table hide real breaks from review.

## Done when

The named mutants die, the stale comments are gone, `OUTPUT_CAP_BODY_KEY` derives from one table, and a verify with no init frame has a server case.

## Evidence

Filled at landing: what ran and where its output is.
