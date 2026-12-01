---
kind: bug
status: open
updated: 2026-12-01
priority: P2
challenge: B
scores: 1,1,1,2,2
area: client
plan: buddy
---

# The window refusal points at a section the hatch popup does not have

## What

4433's refusal sentence sends a person to "Advanced -> Context window", but the field is the CONNECTION's own limit field — `CONNECTION_LIMIT_FIELD_NAMES.window`, "Context window, in tokens" (`packages/client/src/features/credentials/lib/credentials-names.ts:238`), rendered by the connection editor, which already marks the fact as estimated (`connection-editor-model.ts:133`). The hatch popup has no Advanced section, so the path the copy names does not exist there, and a custom connection whose window is guessed — the case the owner raised — reads as a dead end even though the row stays offered (`PICKABLE_REFUSALS` in `verbs/hatch.ts:68`) and stating the window makes it bindable.

## Why

The refusal only works if the person can act on it: a custom endpoint has no probe, so the manual window field is the whole remedy, and the copy must name it where it lives.

## Done when

The sentence names the connection's own Context window field and says the fix happens on the connection, not in the hatch; a CT asserts the copy names that field, and a custom row with a stated window hatches in the same test.

## Evidence

Filled at landing: what ran and where its output is.
