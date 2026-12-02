---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: B
scores: 1,1,2,2,1
area: tests
lane: small-fixes
plan: buddy
---

# Nothing proves every listed user setting has a teaching leaf

## What

`find_settings` lists every setting from `buddySettingsReference()` (the whole `userSettingsSchema`), but the only contract that checks catalog coverage passes the PROPOSABLE subset: `catalogServedGaps(CONFIG_CATALOG, SERVED)` in `tests/contracts/settings-catalog/buddy-served.contract.test.ts:11-16`. `catalogTeachingGaps` proves every existing leaf teaches, not that every setting has one.

The startup guard in `expert-tools.ts:350-356` checks the proposable set only, by design. So a listed setting with no leaf is explainable by nothing, and no test says whether that is a real set of blind spots or an empty one.

## Why

The familiar answering 'I cannot explain that one' for a setting it just listed is the exact blind spot the authoring work set out to remove, and today nothing counts how many remain or fails when a new one is added.

## Done when

A contract case runs `catalogServedGaps` over the FULL reference and is green, or names every unserved setting as a gap and the item records the decision for each (a leaf, or removed from the list); a newly added setting without a leaf fails the case.

## Evidence

Filled at landing: what ran and where its output is.
