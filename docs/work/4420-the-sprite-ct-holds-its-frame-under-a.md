---
kind: bug
status: open
updated: 2026-12-01
priority: P3
challenge: C
scores: 0,1,0,3,0
area: ui
plan: test-foundation
---

# The sprite CT holds its frame under a loaded runner

## What

test "the sprite is a named image that steps its pose's frames, and a new pose restarts at its row's first frame" in `tests/ui/primitives/sprite/sprite.ct.tsx` failed on GitHub CI: after `page.clock.install()` the sprite still stepped frames 1 to 5 in real time and the expected frame 0 never held. It passes repeated locally.

## Why

A red CT shard on main cancels its sibling shards and blocks the release gate.

## Done when

The case holds the frame on a loaded runner (the clock captures the sprite's timer before mount), proved by a repeated run under load.

## Evidence

Filled at landing: what ran and where its output is.
