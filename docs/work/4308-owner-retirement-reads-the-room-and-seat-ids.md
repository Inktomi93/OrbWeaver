---
kind: work
status: open
updated: 2026-12-01
priority: P3
challenge: C
scores: 1,2,1,1,0
area: sessions
plan: unwired-code
---

# Owner retirement reads the room and seat ids it collects

## What

Wire the reader for `OwnerRetirement.rooms.id` and `seatRows.chatId`, which owner retirement collects and nothing reads.

## Why

The retirement path collects these ids with no reader, so either a step that should act on them is missing or the select is wider than needed.

## Done when

A test through the retirement door shows the ids are used by the step that needs them, or the select drops them with recorded evidence, and the graph rows clear.

## Evidence

Filled at landing: what ran and where its output is.
