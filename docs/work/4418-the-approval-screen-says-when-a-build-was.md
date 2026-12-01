---
kind: bug
status: open
updated: 2026-12-01
priority: P2
challenge: C
area: buddy
plan: buddy
---

# The approval screen says when a build was not test-run

## What

The test-run grant is off by default, since a run may send the user's data to the familiar's provider, so a build reaches the approval screen without ever being exercised (D363: only a run judges plugin behavior), and the screen does not say so.

## Why

A user approving a plugin should know it was never run.

## Done when

The approval screen states the build was not test-run when no run happened, with a CT for both states; the grant stays off by default.

## Evidence

Filled at landing: what ran and where its output is.
