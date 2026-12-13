---
kind: decision
status: blocked
updated: 2026-12-13
priority: P3
challenge: SSS
scores: 2,3,2,1,1
override: SSS
area: chat
blocked: owner
plan: authorization-and-visibility
---

# The owner rules whether memory reaches a member under from-join history

## What

Recall filters digests by the speaking character's join and leave horizons, and members get the recall through the shared prompt. Trace whether a member under from-join history can receive earlier scenes through memory, and record whether memory is exempt from the floor.

## Why

A member who joined late must not read scenes the host chose to withhold.

## Done when

A trace states whether it can happen, and the memory decision says whether memory is exempt from the floor, with a test for the ruled behaviour.

## Evidence

Filled at landing: what ran and where its output is.
