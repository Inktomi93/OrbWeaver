---
kind: work
status: open
updated: 2026-11-30
priority: P3
challenge: C
area: buddy
plan: buddy
---

# Closeness unlocks idle quirks without announcing them

## What

Each bond tier adds idle animations and lines from a `Record` over the tiers, never announced and with no progress bars. The quirk set uses the pack's unused rows: the pet wanders the Den floor left and right with Walk and Run, turns, and sits facing a side. That needs a pose to carry a direction instead of always reading the down row, and lets proud and cheering stop sharing one Happy animation. Attack and Death stay off, and a sheet without a row falls back the way `sleeping` does on a made-your-own sheet.

## Why

Owner pick from a pet-app survey (Mochi, Animal Crossing). Bond gates flavour, never capability.

## Done when

Each tier's quirks appear only at that tier or above, a lower tier never shows them, and a new tier fails `tsc` until it has a row.

## Evidence

Filled at landing: what ran and where its output is.
