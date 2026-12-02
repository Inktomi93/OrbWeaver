---
kind: work
status: doing
updated: 2026-12-02
priority: P2
challenge: A
scores: 2,2,2,2,2
area: buddy
lane: live-helping
plan: buddy
---

# No live case asks the familiar to find or change a setting

## What

The settings tools — `find_settings`, `explain_setting`, `link_setting`, the settings proposal and the instance-settings proposal — are proven only against a scripted HTTP edge (`tests/server/domain/buddy/verbs/expert-tools.int.test.ts:4`, the corpus responder). That proves each tool's shape and the host's refusals; the model's choice is written by the test.

`tests/e2e/live-buddy.spec.ts` is the only suite where a real model decides, and its five cases are ask, limit, failed checks, a plugin build and a hatch. None asks for a setting: not to find it, not to explain it, not to change it.

## Why

'Help me find and tweak settings' is the familiar's oldest promise and the one 4481's settings tools exist for. Today no test would notice if no model ever reached for `find_settings`, or if it proposed a setting the user cannot see.

## Done when

A live case prompts the familiar to find and change one named setting, waits on a host fact — a waiting proposal naming the right key and value, then the stored value after approval — and compares the Den to that fact, never to model prose, in the style the five existing cases already hold.

## Evidence

Filled at landing: what ran and where its output is.
