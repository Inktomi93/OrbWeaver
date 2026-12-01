---
kind: work
status: open
updated: 2026-12-01
priority: P3
challenge: A
scores: 2,2,2,2,3
area: client
plan: buddy
---

# A live build capture renders through the chat wire viewer, not a second one

## What

Chat already has the wire inspector: `packages/client/src/features/chat/components/variant-wire-viewer.tsx` renders a variant's four recorded inputs (prompt, params, macro draws, raw content/freezes) from a stored snapshot. 4443's capture is a different source — the live provider body per build step, keyed by `BuddyStepRef`, read through `__orb.buddy(id, limit?)` — and today it has no UI. Hold the rule now, before a UI exists: the presentational part of the wire viewer (messages with roles, the tool schemas, params) is extracted so a live capture feeds it, and no second renderer for a messages array is written. If the viewer cannot take a capture without duplicating itself, change the viewer.

## Why

Two renderers for one wire shape drift; the chat viewer already encodes what a person reads, and a build inspector showing the same shape differently is a second vocabulary for one fact.

## Done when

One component renders a wire (roles, messages, tools, params) for both a stored variant snapshot and a capture-shaped input; a CT mounts it with a capture and asserts the same role/tool rendering; a grep finds no second messages-array renderer in the dev or buddy features.

## Evidence

Filled at landing: what ran and where its output is.
