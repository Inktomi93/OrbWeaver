---
kind: bug
status: open
updated: 2026-12-04
priority: P3
challenge: D
scores: 0,0,0,1,0
area: client
---

# The connection page's back link measures under the touch target size on a phone

## What

The design audit measured Back to Connections at a 40px target on a phone width; it was not checked by hand. Confirm with coarse-pointer emulation and fix through the shared primitive if it holds. Source: `reports/ux-reviewer/2026-12-04-model-facts-structured-editor.md`.

## Why

Touch targets under the house minimum are hard to hit.

## Done when

The back link measures at or above the house touch minimum under coarse-pointer emulation, or the finding is refuted with the measurement.

## Evidence

Filled at landing: what ran and where its output is.
