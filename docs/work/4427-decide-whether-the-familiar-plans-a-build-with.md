---
kind: decision
status: open
updated: 2026-12-01
priority: P2
challenge: C
scores: 1,2,1,1,0
area: buddy
plan: buddy
---

# Decide whether the familiar plans a build with the user before it writes code

## What

`BUDDY_ASK_TOOL`'s prompt (`substrate/prompt.ts`) tells the familiar to ask only when the request leaves open what the plugin does and to pick a sensible default for every detail, so "make me minesweeper" builds at once with no design questions. The owner expected a short design exchange first (size, look, rules). Rule whether a build opens with a brief plan the user confirms or adjusts, always or only above some size, and change the prompt and the Den to match. The owner's words, from the first real build on an OpenRouter Sonnet connection (`deja:4ad6bae7-12b6-4c5f-a3b7-8a5ccdf736a9`): "it didnt ask me any design questions and then it all just showed up at once".

## Why

The owner's first build skipped the conversation they expected, and a plan step is where the user shapes what gets built.

## Done when

The ruling is recorded, the prompt and any plan card follow it, and a scripted build case shows the familiar asking or planning as ruled.

## Evidence

Filled at landing: what ran and where its output is.
