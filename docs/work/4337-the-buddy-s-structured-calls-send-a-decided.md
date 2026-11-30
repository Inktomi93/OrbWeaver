---
kind: work
status: open
updated: 2026-11-30
priority: P3
challenge: B
area: buddy
plan: buddy
---

# The buddy's structured calls send a decided sampling setting

## What

Decide and send a sampling setting, such as a low temperature, on the buddy's structured calls (fact extraction and the hatch soul).

## Why

They send none. One of two live fact extractions returned an empty list on clear facts, while the same replay returned three.

## Done when

The setting is chosen with its reason, measured live over several runs with the extraction rate recorded in a lane report, and pinned by a test that the call carries it.

## Evidence

Filled at landing: what ran and where its output is.
