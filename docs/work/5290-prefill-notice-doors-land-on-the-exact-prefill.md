---
kind: work
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,0,1,1
area: chat
---

# Prefill notice doors land on the exact prefill, whichever home holds it

## What

The host's tools-on prefill notice opens the preset's Prompt view, not the section row that holds the prefill, because a section key cannot ride the room bus; and a prefill authored in lore, persona or a card note gets no door at all. Land the door on the exact section (a host-side lookup by a closed reference, never free text on the bus) and give the remaining homes their doors. Fold the second copy of `THIS_CHAT_PROCEDURES` in `rewrite-keep-correction.ct.tsx` into its one home.

## Why

From the mf10 lane report (deja:bf25abe9-2547-406e-bdac-86038ecedfb0): the host still hunts for the prefill row, and three prefill homes give no way to it.

## Done when

Each prefill home's notice opens the host at the exact row that holds the prefill, proven by a CT per home, and the CT procedure list has one home.

## Evidence

Filled at landing: what ran and where its output is.
