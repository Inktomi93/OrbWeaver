---
kind: work
status: open
updated: 2026-12-01
priority: P3
challenge: B
scores: 1,1,1,2,1
area: client
plan: buddy
---

# The approval screen's Install buttons sit below the plugin's whole diff

## What

The approval screen moved to the top of the Den's Changes, but its decision (`Install` and `Install and enable`) still renders after every file's diff, so a larger plugin pushes the one decision below a long scroll. Put the decision beside the ask, with the diff below or folded, or pin the two buttons under the ask while the diff scrolls.

## Why

The one place a user approves a plugin should not hide its decision under the evidence.

## Done when

A CT proves both answers are visible next to the ask for a plugin whose diff spans several files, and the diff remains readable below or folded.

## Evidence

Filled at landing: what ran and where its output is.
