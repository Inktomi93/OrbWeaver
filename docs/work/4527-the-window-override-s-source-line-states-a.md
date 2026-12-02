---
kind: bug
status: doing
updated: 2026-12-02
priority: P3
challenge: B
scores: 1,1,1,2,1
area: inference
lane: audit2-server
plan: buddy
---

# The window override's source line states a value the user never saw

## What

After typing a model id and a window on the seeded connection row, the capability readout said `your override: it was 262,144 tokens` — but the same row had read `8,192 tokens` before the edit, as the assumed floor. `baseline` is the fold computed WITHOUT the declaration (`packages/inference/src/resolve/resolve-task.ts:609,628`, `connection-capability-fact-model.ts:181`) and is re-synthesized on the current evidence, so changing the model id in the same save moved it from the assumed floor to the large-VRAM default (`packages/inference/src/catalog/endpoint.ts:668`).

## Why

The sentence reads as history — what the connection said before — and it is a different fold of the same evidence. A capability readout that states a number the user never saw is a false statement in the one place they check.

## Done when

The source line names what the override replaced at the moment it was made, or says plainly that the baseline is computed on current evidence; a case edits the model id and the window in one save and asserts the sentence cannot claim a prior value that was never displayed.

## Evidence

Filled at landing: what ran and where its output is.
