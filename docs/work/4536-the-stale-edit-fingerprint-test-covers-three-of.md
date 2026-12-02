---
kind: work
status: doing
updated: 2026-12-02
priority: P2
challenge: B
scores: 1,1,2,2,1
area: tests
lane: authoring-fixes
plan: buddy
---

# The stale-edit fingerprint test covers three of the eight fields it guards

## What

`tests/contracts/automation/rule-fingerprint.contract.test.ts:20-29` mutates three of the eight fields in `automationRuleEditableOf` and calls that "different for any edited field". Dropping one field from the projection stays green, and that is exactly the stale guard going blind: an edit to the dropped field would not change the fingerprint, so a moved row would be accepted.

## Why

The fingerprint is the only thing standing between an edit proposal and a rule that changed while the familiar was reading it. A guard tested on a sample of its own fields is a guard that can lose a field silently.

## Done when

The case derives its field list from the projection (or from the editable schema's keys), mutates every one, and asserts the fingerprint moves for each; a removed field fails the case rather than passing it.

## Evidence

Filled at landing: what ran and where its output is.
