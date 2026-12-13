---
kind: work
status: open
updated: 2026-12-01
priority: P3
challenge: C
scores: 1,0,1,1,1
area: server
---

# Automation suggestion refusal codes have no exported home

## What

SuggestionRefusedError builds its code as automation_suggestion\_<code> in packages/server/src/domain/automation/contract/errors.ts from file-local constants in `packages/server/src/domain/automation/verbs/confirm-suggestion.ts`. Tests spell the composed literal: dispatch.int.test.ts (two sites), plugin-ask-confirm.int.test.ts (two sites), analysis-confirm.int.test.ts (one site).

## Why

Spine-Testing section 9 and the authoring checklist step 10 require every error code from its production home; a renamed code passes these tests only by accident.

## Done when

The suggestion refusal codes live in one exported \*\_CODES object read by production and by every test site.

## Evidence

`AUTOMATION_SUGGESTION_REFUSAL_CODE` and `AUTOMATION_REORDER_REFUSAL_CODE` in `packages/contracts/src/automation/index.ts` hold the full codes. `SuggestionRefusedError` and `RuleReorderError` take a typed member, and `orb/refusal-code-literal` refuses a spelled code at their slots. The five test sites in dispatch, plugin-ask-confirm and analysis-confirm, plus the reorder case in `tests/server/domain/search/persistence/owned-provenance.suite.int.test.ts`, read the same maps.
