---
kind: work
status: doing
updated: 2026-12-02
priority: P2
challenge: A
scores: 2,2,2,2,2
area: buddy
lane: den-fire
plan: buddy
---

# No live case proves a rule the familiar authored actually fires

## What

The authoring seam is proven against a scripted model: `expert-tools.int.test.ts` scripts the `describe_rule` / `find_rules` / `draft_proposal` calls, and the apply cases check the proposal parses, the stale fingerprint refuses and the scope mismatch refuses. Nothing takes a rule a real model wrote, approves it, emits the event it watches, and checks the engine fired it and ran the action.

The audit already showed what that gap costs: 4534's preset-minted rules were stamped `user`, invisible to the kill switch — found by reading, not by a test.

## Why

A rule that saves but never fires is the failure mode with no symptom: the familiar says it made the rule, the user sees it listed, and nothing happens on the event. Only a live fire proves the trigger, the predicate and the action agree with the teaching the model wrote them from.

## Done when

A live case has the familiar author a rule from an intent, the user approves it, a real event the rule watches is emitted, and the host records the fire and its action's effect; the Den shows that record, and the kill switch is asserted to turn the rule off afterwards.

## Evidence

The host facts are proven, and the Den half is not: the case shows a rule with `origin: buddy` and enabled, `listFires` outcome `fired`, the chips named from its stored choices, and `disableBuddyRules` flipping only it while a seeded control rule stays on and fires. Hosted model, 20.3s.
It is Refs, not Closes, because its Done-when asks the Den to show the record and the Den has no automation fire surface (`den-context-tabs.tsx:1-2`). Boarded separately; this item closes when that surface exists and the case reads it.
