---
kind: work
status: doing
updated: 2026-11-29
priority: P3
challenge: C
area: automation
lane: claude-b
plan: unwired-code
---

# Automation depth residue: the trigger list CT, the hidden-message depth branch and two notes

## What

From the claude-b review: the rule editor now offers five more triggers and no CT renders that list (rule-editor-settings.tsx); no test can catch a regression in fact-resolver's messageHidden depth branch because no rule path hides messages; the unwired boundaries reader takes onConflictDoUpdate set only in the set: {...} form; the member-visibility.ts header says a dropped held tail costs nothing, which the impersonation draft contradicts.

## Why

An untested trigger list and depth branch can regress silently, and a false header misleads the next reader.

## Done when

A CT renders the full trigger list; an int case at the composed root pins the messageHidden depth read (`tests/server/domain/automation/engine/edit-plane-triggers.int.test.ts`); boundaries reads the shorthand set form or records why not; the member-visibility header names the impersonation exception.

## Evidence

Filled at landing: what ran and where its output is.
