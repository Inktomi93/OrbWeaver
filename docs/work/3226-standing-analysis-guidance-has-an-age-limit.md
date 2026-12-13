---
kind: bug
status: open
updated: 2026-12-13
priority: P3
challenge: B
scores: 2,2,2,1,1
area: automation
plan: rpg-correctness
---

# Standing analysis guidance has an age limit

## What

Analysis guidance is injected every turn while its rule is enabled and never expires. Stamp guidance with the beat it was written at and stop injecting it after a stated number of beats, or have the rule editor state that it never expires.

## Why

Guidance about a scene that ended keeps steering the story.

## Done when

A test shows guidance stopping after its limit, or the editor text states that it never expires.

## Evidence

Filled at landing: what ran and where its output is.
