---
kind: bug
status: open
updated: 2026-12-04
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
---

# The LiteRouter live image case names a model the live list no longer carries

## What

The live suite's image case fails with `expected undefined to match object { outputModalities: ['image'] }`: the model it names is not in the live model list any more, so the row's capability lookup returns nothing. The chat case's model assumption survived; the image one did not.

## Why

A live case pinned to an upstream model id is a timer, not a test. It reads as a product failure when it is a stale fixture, and a stale fixture gets deleted rather than updated, which loses the coverage the live run exists for.

## Done when

The image case takes its model from the live list the same read already returns, skipping with a stated reason when the list carries no image model, and the assertion names what it expected rather than a fixed id.

## Evidence

Filled at landing: what ran and where its output is.
