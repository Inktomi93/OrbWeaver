---
kind: bug
status: doing
updated: 2026-12-02
priority: P2
challenge: A
scores: 2,2,2,2,2
area: tests
lane: live-harness
plan: buddy
---

# The live build case reads the chat transcript, so a silent build looks like no calls at all

## What

`noticeAfterBuild` builds its diagnosis from `whatTheFamiliarDid()` (`tests/e2e/live-buddy.spec.ts:282`), which reads `buddy.chatTranscript` — the familiar's chat — while the build's steps and calls live in `buddy.transcript({ sessionId })`. So a build with calls reports `calls: none`, and a build that genuinely made none reads the same.

Found while the scorecard's case 3 failed on both models: the `calls: none` attached to both diagnoses was the harness looking in the wrong place, not the model failing to call.

## Why

This is the live suite's own rule inverted: a host fact that lies is worse than no diagnosis, because the next reader uses `calls: none` to conclude the model did nothing and goes hunting the model instead of the harness.

## Done when

The build diagnosis reads the build's own transcript (its session id) and every message it prints is derived from that, with a case that fails when a call exists and the diagnosis says none.

## Evidence

Filled at landing: what ran and where its output is.
