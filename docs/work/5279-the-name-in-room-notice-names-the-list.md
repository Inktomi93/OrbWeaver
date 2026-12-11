---
kind: work
status: open
updated: 2026-12-11
priority: P3
challenge: C
scores: 1,1,0,1,1
area: chat
plan: model-facts
---

# The name-in-room notice names the list that held the skipped ban

## What

When a ban entry matches a name in the room, D358's allow-list drops it and the turn raises `sampling_knob_dropped` with cause `name-in-room`. The chat bus carries only the knob and the cause, so the room's notice says "a word list" and cannot name which list held the entry. Carry the list's name (a library name, never phrase text) or say it was an extra, so the reader knows where to edit.

## Why

The notice tells the user a ban was skipped but not where to fix it. From the wl3 lane report (deja:bf25abe9-2547-406e-bdac-86038ecedfb0).

## Done when

The name-in-room notice names the list or says extra, proven by a composed-root test and a CT, and the bus still carries no phrase text.

## Evidence

Filled at landing: what ran and where its output is.
