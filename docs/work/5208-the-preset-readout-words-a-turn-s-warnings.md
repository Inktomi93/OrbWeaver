---
kind: work
status: open
updated: 2026-12-11
priority: P3
challenge: C
scores: 1,1,0,1,1
area: client
plan: model-facts
---

# The preset readout words a turn's warnings as a preview, not in the toast's past tense

## What

The readout's turn-warning lines reuse the toast copy through resolvedWarningText, so a preview of a turn not yet sent reads 'was sent' and 'the other one was kept'. Give the readout its own present-tense wording for each settings_adjusted class, so the two surfaces share the facts and not the tense.

## Why

The UX review of the wrap-up surfaces found the readout speaking in the past tense about a turn that has not run (finding 9 of that review); 5202 fixed the tone and left the tense.

## Done when

Each settings_adjusted class has a readout sentence in the present or future tense, a test asserts none of them contains a past-tense verb of the toast's, and the readout CT shows one.

## Evidence

Each `settings_adjusted` class a resolver can raise has a present-tense readout sentence (`previewAdjustmentText` in `packages/client/src/lib/adjustment-notice.ts`); the room notice keeps its past tense. Exhaustive by `assertNever`. `tests/client/features/chat/lib/warning-notice.test.ts` asserts no readout sentence matches the toast's past-tense verbs, with a positive control that the toast does use them. Red: the `effort_dropped` sentence changed to "reasoned at its own" failed with its text quoted. The readout CT passes (5 passed) and shows the changed text. Ran: `pnpm test tests/client/features/chat/lib/warning-notice.test.ts`, 17 passed; typecheck, eslint, knip clean. The compatibility class is chat's own sentence for an SDK code and never reaches a resolver, so the readout has no line for it.
