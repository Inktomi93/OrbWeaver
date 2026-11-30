---
kind: bug
status: open
updated: 2026-11-30
priority: P2
challenge: C
area: automation
plan: buddy
---

# The rules list shows a familiar-made rule's origin and turns them all off at once

## What

The rule view carries `origin` and the server has `automation.disableBuddyRules`, but no client shows the origin or calls the control (D364).

## Why

A user cannot see which rules their familiar made, and the promised one switch to stop them all does not exist in the app.

## Done when

The automation rules list marks familiar-made rules and offers one control that turns them all off, with component cases for both.

## Evidence

Filled at landing: what ran and where its output is.
