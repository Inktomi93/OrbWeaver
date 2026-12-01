---
kind: bug
status: doing
updated: 2026-12-01
priority: P3
challenge: A
scores: 2,2,2,2,2
area: client
lane: den-fixes
plan: buddy
---

# The approval's Where it appears trusts the bundle's own claim

## What

`packages/client/src/features/plugin/components/buddy-proposals-section.tsx:115,215` renders the approval's `Where it appears` from `manifest.surfaces`. The server refuses a plain mismatch (`approval.ts:101`) but skips the check whenever any registration is open, and the toolchain only cross-checks literal one-direction cases — so the card can present a bundle's unchecked claim as the host's finding. The surface model itself is under adjustment: much plugin UI is hardcoded today and the owner wants authors more freedom over where their UI goes, so DO NOT couple this card to the current anchor tuple or build host-side proof against the trial's registrations now. The immediate honest fix is the label: the list says it is what the plugin declares, not what the host found. Revisit proof only when the surface model settles.

## Why

The line exists so a person can find a plugin they approved; today it reads as a host finding when it is an author claim. The anchor set is about to move, so a check bound to it would be churn, not safety.

## Done when

The card says the list is the plugin's own declaration, in the app's words, and never presents it as the host's finding; nothing new is bound to the anchor tuple beyond the copy record that already fails `tsc` on a new anchor; when the surface model changes, the label is the part that survives.

## Evidence

Filled at landing: what ran and where its output is.
