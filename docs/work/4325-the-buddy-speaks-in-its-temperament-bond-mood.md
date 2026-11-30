---
kind: work
status: open
updated: 2026-11-30
priority: P2
challenge: B
area: buddy
plan: buddy
---

# The buddy speaks in its temperament, bond, mood and stats

## What

Build a host-written voice block from the companion row: a fixed voice line per temperament, one line per bond tier (from formal to familiar), the current mood, and the top stats as voice traits (wit makes it joke, warmth makes it warm, lore makes it reference, focus keeps it terse, mischief makes it tease). Send it in the buddy's preamble for workspace builds and in the buddy's own chat area. Write it once when a build or chat turn begins, so the cached prefix stays stable within that build or turn.

## Why

Owner ruling: personality, levels and stats affect only dialogue and how the buddy speaks, never a gate. Today the preamble (`preambleText` in `substrate/companion.ts`) sends only the name and the bare temperament word. Bond, mood and stats show in the Den and reach the model not at all.

## Done when

The voice block is assembled only from typed companion fields, never model text, and each temperament, tier, mood and stat has a mapped line, so a new member fails `tsc`. A test asserts that two companions differing in each field send different voice lines, and that no capability, tool list, limit or grant differs between them. The Den readout is unchanged.

## Evidence

Filled at landing: what ran and where its output is.
