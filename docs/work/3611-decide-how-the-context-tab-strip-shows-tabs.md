---
kind: decision
status: open
updated: 2026-12-13
priority: P2
challenge: SSS
scores: 2,2,1,2,1
override: SSS
area: ui
plan: cross-surface-consistency
---

# Decide how the context tab strip shows tabs that do not fit

## What

Seven context tabs share a strip too narrow for them, and the overflow cuts a label mid-word, as in Preview and Look (packages/client/src/features/app-shell/components/context-rail.tsx). D313 rules a scrolling tab strip. Option A, recommended: the strip scrolls and snaps in whole tabs so no label is ever cut, which keeps D313. Option B: tabs that do not fit move into an overflow menu, which amends D313.

## Why

A tab cut mid-word reads as broken and hides what the tab is.

## Done when

The owner picks A or B, the ruling is recorded, and a work item to build it is minted.

## Evidence

Owner ruling (deja:53a51efa-f1a9-4ba1-b5f4-e18167c87fd4): option A. The strip scrolls and snaps to whole tabs, so no label is cut. D313 stands.
