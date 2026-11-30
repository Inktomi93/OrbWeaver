---
kind: work
status: open
updated: 2026-11-30
priority: P2
challenge: B
area: buddy
plan: buddy
---

# A provider failure during a build reads as a provider failure, not a broken build

## What

Split a build that ends because the model provider failed (an API error, a timeout, an outage) from one whose checks failed. The provider failure gets its own outcome and its own notification, which says the model could not be reached and whether the build will resume.

## Why

Claude Code separates `StopFailure` (an API error) from a normal stop. Today a provider outage raises `buddy-build-failed`, which reads as the user's plugin being broken.

## Done when

`BUDDY_BUILD_OUTCOMES` and the notification types carry the provider-failure member exhaustively. The companion event for it sets no failure mood. A planted provider error ends the build in the new outcome with the new notice, and a failing check still ends in failed-checks.

## Evidence

Filled at landing: what ran and where its output is.
