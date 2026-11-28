---
kind: bug
status: doing
updated: 2026-11-28
priority: P2
challenge: B
area: tooling
lane: wt/agent-a09205472bab98d8e
plan: unwired-code
---

# Member reads from the testkit do not count as product reads in the unwired graph

## What

In the whole-tree graph, EffectivePreset.presetId, CorpusHit.blockKeys and EntryView\.worldBookId are written by server code and read only from tests/support (corpus-library-relations.ts, corpus-search.ts, corpus-library.ts), yet they report no row: a testkit read counts as a product read, so the member leaves every unread bucket and its judged entries under 3798 read as row-gone.

## Why

A member only tests read is a production gap, and counting the testkit as a reader hides it and strands the owner's judged entries.

## Done when

A member read only from tests or tests/support reports in an unread member bucket with its test reader named, a red-first test in tests/tooling/unwired covers it, and the three 3798 entries report as judged on a whole-tree run.

## Evidence

Filled at landing: what ran and where its output is.
