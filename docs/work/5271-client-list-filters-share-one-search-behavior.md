---
kind: work
status: open
updated: 2026-12-13
priority: P3
challenge: B
scores: 2,1,1,1,1
area: search
plan: search-behavior
---

# Client list filters share one search behavior

## What

From the same search inventory (deja:bf25abe9-2547-406e-bdac-86038ecedfb0). About a dozen client lists filter by hand with `toLowerCase().includes` (presets `features/preset/lib/preset-search.ts`, world info, tags, roster, regex in three places, refinery, templates, den, extensions, the character tag facet), each with its own needle copy, while settings and the model picker use the shared `@orb/ui` fuzzy search, and `packages/ui/src/primitives/macro-textarea/macro-textarea.tsx` builds its own MiniSearch. Give every bounded client list one shared matcher (the `@orb/ui` fuzzy search, or one shared substring filter if fuzzy is wrong for a list), deciding the behavior once with a ux review; keep the intentional startsWith typeaheads.

## Why

The same query matches differently from screen to screen, and each copy is one more place a fix must land.

## Done when

- [ ] Every bounded client list filter uses the one shared matcher, macro-textarea uses the shared wrapper, behavior is the same across lists, proven by CTs, and no per-feature needle copy remains.

## Evidence

Filled at landing: what ran and where its output is.
