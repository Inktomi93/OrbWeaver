---
kind: plan
status: active
updated: 2026-12-13
rank: 30
---

# Connection setup speaks in one voice and every blocking notice links to its fix

## Goal

The add-connection and limits dialogs use one voice and name the cause of a refusal, and a warning or state that blocks the user links to the setting that fixes it.

## Shape

Each item gets re-derived against the tree first. The copy is fixed in one client batch with CTs, and a ux-reviewer pass runs at the end.

## Rejected

One line per option and the reason it lost.

## Coupled sites

Every file a lane must touch, one line each.

## Test plan

Each red-first test and its planted control; the suites that run.
