---
kind: bug
status: doing
updated: 2026-12-01
priority: P2
challenge: B
scores: 1,1,1,2,2
area: client
lane: den-stopped
plan: buddy
---

# The window refusal points at a section the hatch popup does not have

## What

4433's refusal sentence sends a person to "Advanced -> Context window", but the field lives on the CONNECTION, set up under Settings -> Connections: `CONNECTION_LIMIT_FIELD_NAMES.window`, "Context window, in tokens" (`packages/client/src/features/credentials/lib/credentials-names.ts:238`), rendered by the connection editor, which already marks the fact as estimated (`connection-editor-model.ts:133`). The hatch popup has neither an Advanced section nor that field, so the named path does not exist there, and a custom connection whose window is guessed — the case the owner raised — reads as a dead end even though the row stays offered (`PICKABLE_REFUSALS` in `verbs/hatch.ts:68`) and stating the window on the connection makes it bindable.

## Why

The refusal only works if the person can act on it: a custom endpoint has no probe, so the manual window field is the whole remedy, and the copy must name it where it lives.

## Done when

The sentence says Settings -> Connections, names that connection's Context window field, and says the fix happens on the connection rather than in the hatch; a CT asserts the copy names that path, and a custom row with a stated window hatches in the same test.

## Evidence

Filled at landing: what ran and where its output is.
