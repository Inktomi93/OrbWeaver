---
kind: bug
status: open
updated: 2026-12-10
priority: P3
challenge: D
scores: 0,0,1,1,0
area: embeddings
plan: model-facts
---

# Embed generation facts read degrades to null instead of throwing

## What

`packages/server/src/domain/embeddings` `generation.ts` near line 146 parses stored `space_facts` with a throwing `.parse`; follow the house read-seam convention and degrade a malformed stored value to no facts.

## Why

A malformed stored row would throw out of the rebuild confirm read instead of saying the facts were not recorded; the wrap-up review found it.

## Done when

A generation whose stored facts fail the schema reads as not recorded, with a test that plants the malformed value and goes red against the throwing parse.

## Evidence

Filled at landing: what ran and where its output is.
