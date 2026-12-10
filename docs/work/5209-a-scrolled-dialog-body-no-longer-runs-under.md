---
kind: bug
status: open
updated: 2026-12-10
priority: P3
challenge: B
scores: 2,2,1,1,2
area: client
plan: model-facts
---

# A scrolled dialog body no longer runs under the corner close button on a phone

## What

In a dialog with a corner close button, a form body that scrolls on a phone slides its fields under the X: in the Add connection dialog the X overlaps the What is it select. Keep the X clear of scrolled content without moving it from one field step in from the popup corner, which form-dialog-close.ct.tsx pins, and without breaking the 300% text landscape case in preset-fork-choice.ct.tsx.

## Why

The UX review of the wrap-up fixes found it. A fixed header row above the body clears the overlap but breaks both of those CTs, so it needs a design ruling on where the X lives, not a quiet edit of the shared dialog.

## Done when

A CT that scrolls a field to the top of a phone-width dialog shows no overlap with the close button, red on the current layout, with form-dialog-close.ct.tsx and preset-fork-choice.ct.tsx green.

## Evidence

Owner ruling on where the close button lives: "Reserve the corner" (deja:64c78e53-479e-4fb9-8f2f-1ddb961ff34b). The button stays out of the flow; the scroll body gets a top-end inset the size of the button's hit area, so content stops short of it. A fixed header row was rejected because it broke `tests/client/components/form-dialog-close.ct.tsx` and the 300%-text landscape case in `preset-fork-choice.ct.tsx`.
