---
kind: work
status: doing
updated: 2026-12-03
priority: P3
challenge: B
scores: 1,1,1,2,1
area: inference
lane: fact-bugs
---

# The input limit is derived in prose where a leaf could state it

## What

A GPT-5-class id caps input at its context window less its max output, and that rule lives in a curated row's comment plus the window value. models.dev states `limit { context, input, output }` as three fields. Our capability shape has `context.window` and `output.maxTokens`, so input is inferred wherever it matters.

## Why

An inferred limit is one edit away from a wrong one, and the surfaces that show a window should be able to say which the model actually accepts as input. The rule is already known; it should be a value with a derivation, not a paragraph.

## Done when

The capability shape carries an input limit distinct from the context window, computed from the stated window and output cap where a vendor states only the pair, shown where the window is shown, and the GPT-5-class rule is a derivation in one home with a case.

## Evidence

Filled at landing: what ran and where its output is.
