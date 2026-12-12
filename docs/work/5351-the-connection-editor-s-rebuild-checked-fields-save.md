---
kind: work
status: open
updated: 2026-12-12
priority: P2
challenge: C
scores: 1,1,1,1,1
area: client
plan: inference-flow
---

# The connection editor's rebuild-checked fields save through the autosave boundary and never drop an edit

## What

The connection editor's rebuild-checked fields (model, server URL, background switch, vector facts) save through a hand-rolled queue in `packages/client/src/components/reindex-confirm.tsx` (5340), which drops unwritten edits when the editor hides or unmounts. That is a second save driver beside the D78 autosave boundary (`packages/client/src/forms/editor/create-autosave-entity-form.tsx`), whose law is one persistence seam per form and a teardown flush that never drops an edit. Move these fields onto the D78 boundary. The rebuild guard becomes a gate inside that seam: an edit whose preview moves nothing saves like any autosave field, flush included; only an edit that needs the user's confirm waits for it, and an unconfirmed edit at teardown is the one case that cannot be written, kept as a named notice.

## Why

D78 says autosave flushes and never drops, and the owner expects that; the queue drops a background-switch flip that moves nothing when the user clicks another rail section.

## Done when

The rebuild-checked fields mount through the D78 boundary with no second save driver; a shell CT flips the switch on a chat row, hides the section before the preview answers, and finds the flip saved; a confirm-needing edit left unconfirmed at teardown is the only drop, with its notice; the credentials CT directory passes.

## Evidence

Filled at landing: what ran and where its output is.
