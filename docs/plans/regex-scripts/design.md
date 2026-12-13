---
kind: plan
status: active
updated: 2026-12-13
rank: 24
---

# Regex scripts behave in SillyTavern terms and never fail silently

## Goal

The regex library, editor, roster and display depth read and behave the way SillyTavern users expect, and the host is told once, by name, when a script is skipped or degraded.

## Shape

Each item gets re-derived against the tree first, because the triage judged most of them from the item text alone. Items that are gone land with their evidence. The rest are fixed in two batches: the editor and library surface, then host notices for skipped or degraded scripts.

## Rejected

One line per option and the reason it lost.

## Coupled sites

Every file a lane must touch, one line each.

## Test plan

Each red-first test and its planted control; the suites that run.
