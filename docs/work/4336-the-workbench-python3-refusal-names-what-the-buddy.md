---
kind: bug
status: open
updated: 2026-11-30
priority: P3
challenge: D
area: buddy
plan: buddy
---

# The workbench python3 refusal names what the buddy can use

## What

Make the workbench `python3` refusal name `node` and `js`, the runtimes the buddy has.

## Why

The refusal says to use a Node.js bundle the buddy does not have, and the model tried `python3` in two live builds.

## Done when

The refusal names `node` and `js`, red-first.

## Evidence

Filled at landing: what ran and where its output is.
