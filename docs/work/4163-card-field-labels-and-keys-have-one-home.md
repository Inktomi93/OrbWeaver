---
kind: work
status: doing
updated: 2026-11-28
priority: P2
challenge: C
area: client
lane: wt/agent-aa749038c9b598503
plan: unwired-code
---

# Card field labels and keys have one home

## What

MACRO_CARD_FIELD_LABELS (packages/client/src/lib/macro-diagnostic-names.ts:218) repeats six labels of CHARACTER_FACET_LABELS (character-names.ts:5) as literals, and packages/kit/src/macro/types.ts:278 adds a second card field key vocabulary (example, postHistory) beside the card's own.

## Why

One home per concept: two label tables and two key sets for the same card fields drift apart.

## Done when

Macro diagnostics read card field labels from the one character label table and name fields by the card's own key set, with no second tuple.

## Evidence

Filled at landing: what ran and where its output is.
