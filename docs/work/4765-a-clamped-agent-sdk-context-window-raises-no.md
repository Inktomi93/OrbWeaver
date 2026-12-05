---
kind: work
status: open
updated: 2026-12-05
priority: P3
challenge: C
scores: 1,0,0,1,1
area: chat
plan: model-facts
---

# A clamped agent-sdk context window raises no notice in the room

## What

When a preset's Max context exceeds the model's window on the agent-sdk wire, the turn clamps it and returns a `context_window_clamped` warning, but the chat engine lists it with the record-only witnesses, so the user never sees it. Carry it on the chat bus and show a notice the way `reasoning_budget_clamped` does. Source: the 4653 fix-leg report.

## Why

A user's stated setting that was overridden is the silence this plan exists to remove.

## Done when

A clamped window raises one notice naming the asked and applied window, with a CT.

## Evidence

Filled at landing: what ran and where its output is.
