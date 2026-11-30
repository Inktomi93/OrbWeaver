---
kind: work
status: open
updated: 2026-11-30
priority: P3
challenge: A
area: buddy
plan: buddy
---

# The buddy reacts to app events with a short line

## What

Port neo-tavern's reaction engine. A host event the buddy already records (a build landed or failed, a chat turn, presence idle or wake) yields at most one short line in the Den bubble and a kept line history, alongside the mood change. Lines are throttled per user and deduped per event, and a failure bypasses the cooldown. The buddy's own bound model writes the line in its voice (4325), with structured output only. Fixed lines per mood are the fallback when the model is unavailable, chosen deterministically from the event key. The user can turn reactions off.

## Why

The old buddy in `Inktomi93/neo-tavern` (`src/server/domain/buddy/observer/`) felt alive because it spoke when things happened. Ours changes mood and pose, but its Den line is fixed copy per mood (`DEN_MOOD_LINE`), so it never says anything about what just happened.

## Done when

A line is raised only from a host event, never from model text, and is never sent back to the model as an instruction. Reactions are plain chat calls that never count against a workspace limit, and depend on no local model being present. The cooldown, dedup, failure bypass and reactions-off cases are each red-first. The fixed-line fallback gives the same line for the same event, and the Den shows the bubble and the history with a CT.

## Evidence

Filled at landing: what ran and where its output is.
