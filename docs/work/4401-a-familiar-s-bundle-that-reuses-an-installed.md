---
kind: bug
status: open
updated: 2026-11-30
priority: P2
challenge: C
area: buddy
plan: buddy
---

# A familiar's bundle that reuses an installed plugin's id shows that it replaces it

## What

The upgrade target is chosen by the manifest id the familiar writes (`bundle-files.ts:64-70`, `approval.ts:144-147`), so a bundle named one thing with another plugin's id upgrades that plugin, and the approval screen does not name the installed plugin it replaces.

## Why

The user approves a diff against a plugin they did not mean to change, which keeps its grants and data.

## Done when

An upgrade approval names the installed plugin it replaces, and a familiar bundle whose name differs from the installed one with its id is refused or flagged, with a case for each.

## Evidence

Filled at landing: what ran and where its output is.
