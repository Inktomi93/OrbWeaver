---
kind: bug
status: open
updated: 2026-12-13
priority: P3
challenge: C
scores: 1,0,1,2,1
area: ui
plan: cross-surface-consistency
---

# MutedLine keeps a caller's data-slot

## What

MutedLine sets its own data-slot after spreading the caller's props, so a caller's data-slot is silently overridden.

## Why

A primitive that drops a caller's slot breaks the selectors and styles keyed on it without a signal.

## Done when

A caller's data-slot reaches the DOM, or the primitive's type refuses the prop, with a CT.

## Evidence

Filled at landing: what ran and where its output is.
