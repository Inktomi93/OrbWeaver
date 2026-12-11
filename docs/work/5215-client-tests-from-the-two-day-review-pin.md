---
kind: work
status: open
updated: 2026-12-11
priority: P3
challenge: C
scores: 1,1,0,1,0
area: client
plan: model-facts
---

# Client tests from the two-day review pin the copy and behavior they claim

## What

From `reports/code-reviewer/2026-12-10-two-day-client.md`: `connection-editor-staged-facts.ct.tsx` checks hand-typed substrings; `staged-turn-notices.ct.tsx` takes its expected text from `warningNotice`; `preset-readout-turn-warnings.ct.tsx` copies `axisCarriedLines` and never reaches a fallback; the short case in `finished-list.ct.tsx` passes with head-start disabled; `connection-editor-server-type.ct.tsx` uses a literal size instead of the token; the dialog close CT finds the button by a literal instead of `DIALOG_VERBS.close`; `scripts/review-mirror.py` fails on an unstaged deletion of a tracked file; the detection `.catch` in `draft-models-check.tsx` is not stale-gated.

## Why

The review reverted the copy or disabled the feature and these tests stayed green.

## Done when

Each listed test turns red on the break the report planted, expected copy comes from the production constants, review-mirror carries an unstaged deletion, and a refusal for an earlier address cannot mark the current one refused.

## Evidence

Each item fixed, each red on the break the report planted, expected copy from production. Draft refusal: `draft-models-check.tsx` now gates the detection `.catch` on the address the answer was asked about; new CT pair in `add-connection-own-server.ct.tsx` holds the detection read, moves the address, releases a `connection_base_url_invalid` refusal; red with the gate removed ("Expected: 0, Received: 1"). Staged facts: the sleeping-key and flat-fee rows are read from `ENDPOINT_FEATURE_LEAVES_BY_FIELD`. Staged notices: the clamp states "from 5,000,000 to 200,000" and each notice a fact; red with the clamp title reversed. Readout: the CT states the one line sampling carries, no copy of `axisCarriedLines`; the fallback claim is gone with 5211. Finished list: the plain 60-entry case runs under reduced motion beside a tail control; red with the head start disabled. Server type: the value sizes are read against the resolved `text.body` and `text.label` tokens; red with the guess set in `gloss` (Expected 15, Received 10.5). Dialog close: `DIALOG_VERBS.close`. review-mirror: an unstaged tracked deletion is left out of the inventory; scratch-repo run exit 1 before and 0 after. Also fixed a type error in `staged-turn-notices.ct.tsx` (provider id). Ran: the five CT files, 26 passed; `pnpm lint:eslint`, `pnpm typecheck tsconfig.tests-dom.json packages/client/tsconfig.json` clean.
