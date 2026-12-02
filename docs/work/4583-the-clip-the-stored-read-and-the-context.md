---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: B
scores: 1,1,1,2,1
area: tests
lane: properties
plan: buddy
---

# The clip, the stored read and the context size hold no property over arbitrary strings

## What

`clipToolResult` promises an output under the cap with a note naming the cut; `storedToolResult` promises a verbatim result whole or an explicit refusal, never a head; `contextSizeOf` promises a size at or under the window. Each is a pure bound proven by examples — no case feeds arbitrary strings or requested sizes.

## Why

Bounds are exactly what properties are for: an example shows one string is clipped, a property shows no string escapes the cap or arrives as a silent head.

## Done when

Properties over arbitrary strings and requested sizes assert the cap, the refusal-not-a-head rule and `size <= window`, and a planted off-by-one in the clip fails one.

## Evidence

Filled at landing: what ran and where its output is.
