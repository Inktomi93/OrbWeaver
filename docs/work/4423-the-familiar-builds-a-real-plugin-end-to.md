---
kind: work
status: doing
updated: 2026-12-02
priority: P2
challenge: B
scores: 1,2,1,3,0
area: buddy
lane: live-pair
plan: buddy
---

# The familiar builds a real plugin end to end on a local model and on a cloud model

## What

No run proves a hatched familiar can take a request in a session, write a plugin, check, build and test-run it, and land an approval the user applies, on a real model. Drive it once through a local tool-calling model (the 27B lane behind llama-swap) and once through a cloud model, from `tests/e2e/live-buddy.spec.ts` or a live snap drive, and record what each model got wrong. The local drive now builds a standalone dice game end to end once the harness declares the engine's window (4434); the cloud drive is the owner's Minesweeper build, which reached install. Record both transcripts and any model-specific defect in the item, then land it.

## Why

The Familiar's headline promise is building plugins, and every proof so far uses scripted replies.

## Done when

A live run on each model ends with an applied plugin that runs, its transcript and failures recorded in the item, and any model-specific defect filed.

## Evidence

Filled at landing: what ran and where its output is.
