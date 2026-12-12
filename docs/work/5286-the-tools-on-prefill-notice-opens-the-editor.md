---
kind: work
status: doing
updated: 2026-12-11
priority: P3
challenge: C
scores: 1,1,0,1,1
area: chat
lane: wt/agent-a8b6611bebe6a71fe
plan: model-facts
---

# The tools-on prefill notice opens the editor that holds the response prefill

## What

The tools-on notices (`tail_prefill_suppressed_by_tools` on a plain send, the Continue notice) tell the host to turn tools off or remove the response prefill but offer no way there. Give the host's notice a door to the preset editor's response prefill, the way other turn notices carry a door.

## Why

A notice that names a fix with no way to reach it costs the reader a hunt through Settings. From the cn8 lane report (deja:bf25abe9-2547-406e-bdac-86038ecedfb0).

## Done when

The host's tools-on notice opens the preset editor at the response prefill and a member's notice offers no door, proven by a CT.

## Evidence

Filled at landing: what ran and where its output is.
