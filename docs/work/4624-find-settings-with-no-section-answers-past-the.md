---
kind: bug
status: doing
updated: 2026-12-03
priority: P2
challenge: A
scores: 2,2,3,2,2
area: server
lane: settings-overflow
plan: buddy
---

# find_settings with no section answers past the tool-result cap, so the model reads clipped JSON

## What

`find_settings` called with no section answers over `TOOL_RESULT_CHARS_MAX`; the step's record clips it at the cap, so the model receives truncated JSON it cannot parse. Found by the mutation sweep while killing a mutant in `expert-tools.ts` (`412:32`), reproduced through the real suite (`/tmp/opencode/expert-tools-suite-1.log:33`), and left unpinned because a mutation lane does not change production behaviour.

## Why

A clipped tool answer is only honest when the cut is named and the remainder is still meaningful; a clipped JSON document is neither, and the familiar silently answers from a broken payload. The cap is a room limit, not a licence to truncate a structured answer.

## Done when

`find_settings` with no section returns a bounded answer that is valid on its own — a section list plus the keys it holds, or a paged slice with the next page named — and a case drives the no-section call and asserts the model's result is complete JSON under the cap, never a cut.

## Evidence

Filled at landing: what ran and where its output is.
