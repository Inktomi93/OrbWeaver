---
kind: bug
status: doing
updated: 2026-12-02
priority: P2
challenge: A
scores: 2,2,2,2,1
area: client
lane: small-fixes
plan: buddy
---

# A step-limit ending is announced as a failure and gets no closing line

## What

The step ceiling now has a test (`build.int.test.ts`), and writing it exposed the copy: a build that ends `step-limit` raises the `buddy-build-failed` notice, whose row renders "A familiar build stopped with an error" (`packages/client/src/features/notifications/lib/notification-row-copy.ts:33`) and whose catalog line reads "Familiar builds that failed" (`packages/contracts/src/settings-catalog/notifications.ts:17`), while the chip on the row says "Stopped at the step limit".

The Den's transcript also prints no closing console line for `step-limit` (`packages/client/src/features/buddy/lib/den-transcript.ts:325`).

## Why

A build that stopped at a ceiling did what it was told and hit a bound the user set; telling them it failed sends them looking for an error that does not exist, and the console going silent leaves the last thing they see as an unfinished step.

## Done when

A `step-limit` ending raises (or reuses) a notice whose words name the ceiling and are not "error"/"failed" in the row or the catalog, and the console prints a closing line for it; a case asserts the ending's notice copy and the closing line for a build stopped at the ceiling.

## Evidence

Filled at landing: what ran and where its output is.
