---
kind: bug
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,0,1,0
area: tooling
---

# The snap private-values zip packs the same bytes on every run

## What

The snap tool's private-values zip stamps each entry with the wall clock, so two runs over the same values pack different bytes. The plugin packers stamp `PLUGIN_BUNDLE_ENTRY_MTIME` from `@orb/contracts/plugin`, a zone-less civil time, for the same reason.

## Why

A zip whose bytes change with the clock and the host zone cannot be compared across runs or machines; the corpus fixture broke on the same defect.

## Done when

The private-values zip stamps a fixed zone-less entry time, and a test packs the same values twice, under two `TZ` values, and gets identical bytes.

## Evidence

Filled at landing: what ran and where its output is.
