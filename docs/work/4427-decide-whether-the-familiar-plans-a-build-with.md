---
kind: decision
status: open
updated: 2026-12-02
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

Ruled by the owner: no plan gate. A build starts work in its first step, states what it is doing, and asks only when the answer changes what it does next and cannot be inferred — the ask still holds the turn (D370), so it stays available at a real fork.

Recorded as D371 (`docs/adr/0371-a-familiar-s-build-starts-without-a-plan-gate.md`), with the two reasons: the approval that matters is already over what leaves the workspace (the Den's Changes view, before the diff lands), and the live runs showed the gate's cost — a hosted model built without asking while the local one stopped for a question the request had already answered and sat on a held turn.

No code owed: the system prompt already tells the build to ask with choices when the request leaves a real fork open, and the loop has no plan step to remove.
