---
kind: bug
status: open
updated: 2026-12-13
priority: P1
challenge: C
scores: 1,1,1,1,1
area: plugins
---

# Draft Polish's quote transform breaks card blocks and HTML attributes

## What

The Draft Polish plugin's display transform curls straight quotes inside `:::card` blocks and quoted HTML attributes, so `:::card title="…"` renders as literal text with its HTML stripped. Found by the ux review of the frame-fault notices (`reports/ux/2026-12-13-cb-te-client-frame-faults.md`, X1), on a clone of the owner's data with the plugin enabled; a control with only Draft Polish disabled draws the card.

## Why

Every authored card with a quoted attribute breaks for an owner who has Draft Polish on, and the owner has it enabled.

## Done when

A card with `title="…"` and quoted HTML attributes draws as a routed card with Draft Polish enabled, proven by a test that fails on the old transform.

## Evidence

Filled at landing: what ran and where its output is.
