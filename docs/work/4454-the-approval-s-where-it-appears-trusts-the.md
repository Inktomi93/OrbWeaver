---
kind: bug
status: open
updated: 2026-12-01
priority: P3
challenge: A
scores: 2,2,2,2,2
area: client
plan: buddy
---

# The approval's Where it appears trusts the bundle's own claim

## What

`packages/client/src/features/plugin/components/buddy-proposals-section.tsx:115,215` renders the approval's `Where it appears` from `manifest.surfaces`, which only the authoring toolchain cross-checks, and only for literal one-direction cases; the server never compares it with the registrations the trial run holds (`trial-run.ts:30`). The field's header claims it prevents the one outcome it exists for. Compare at review time (the trial's registrations are real) or label the list as declared by the bundle — never present a claim as the host's own finding.

## Why

The line exists so a person can find a plugin they approved; a claim the host did not check is the same failure in a nicer font.

## Done when

The review either proves each declared surface against the trial's registrations and refuses a mismatch, or the card says the list is the bundle's declaration; a CT covers a declared surface with no registration.

## Evidence

Filled at landing: what ran and where its output is.
