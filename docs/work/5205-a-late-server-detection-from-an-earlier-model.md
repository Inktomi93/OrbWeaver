---
kind: bug
status: open
updated: 2026-12-10
priority: P2
challenge: C
scores: 1,1,1,1,1
area: client
plan: model-facts
---

# A late server detection from an earlier model pick cannot set the server type

## What

In the connection add dialog, key each detection answer to the model it was asked for and drop an answer whose model is no longer picked, so an earlier pick's late answer never sets the server type for a newer pick (`draft-models-check.tsx`).

## Why

Code review reproduced it: llama-swap with lane A loaded (answers after 2.5 s) and lane B stopped; pick A then B and the dialog shows vLLM where the basics are right (`reports/code-reviewer/2026-12-10-wrapup-fixes.md` P2-D).

## Done when

A CT that picks A then B with A's detection delayed shows the server type for B, red against the current keying, and the same holds when A's answer lands first.

## Evidence

Filled at landing: what ran and where its output is.
