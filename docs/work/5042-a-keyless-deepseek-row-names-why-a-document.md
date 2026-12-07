---
kind: work
status: doing
updated: 2026-12-07
priority: P3
challenge: C
scores: 1,1,0,1,1
area: inference
lane: wt/agent-aaa0fe30a7e6431c4
plan: model-facts
---

# A keyless DeepSeek row names why a document was withheld

## What

Give the withheld-document warning on a DeepSeek row with no credential its own reason: an upload needs a saved key.

## Why

It reuses the generic withheld-attachment copy, so the user is not told what to fix.

## Done when

A `runChatTurn` case on a keyless row states the reason.

## Evidence

Filled at landing: what ran and where its output is.
