---
kind: bug
status: open
updated: 2026-12-04
priority: P3
challenge: D
scores: 0,0,0,1,0
area: client
plan: model-facts
---

# The two-setting image drop notice title is too long to scan

## What

`warning-notice.ts` titles a two-setting drop as a nine-word sentence with both values, which wraps to two bold lines. Put the setting names in the title and the values in the description. Source: `reports/ux-reviewer/2026-12-04-model-facts-small-surfaces.md` P3-6.

## Why

The notice file header requires a title that scans in under a second.

## Done when

A two-setting drop titles with the setting names only and shows the values in the description, with the existing notice CT updated.

## Evidence

Filled at landing: what ran and where its output is.
