---
kind: work
status: doing
updated: 2026-12-04
priority: P3
challenge: B
scores: 1,1,1,2,1
area: inference
lane: leaf-shapes
plan: model-facts
---

# imageReferences and moderated are declared capability fields nothing reads

## What

`generation.imageReferences` is declared and appears in curated rows, and `moderated` is declared and written, and neither has a reader: no request path forwards image references and nothing acts on the moderation flag. A reads count across the tree finds zero for both.

## Why

A declared capability with no consumer is the same lie as an image route with no path: it says the product supports something it does not. Either wire it or stop declaring it.

## Done when

Each of the two fields either has a reader that changes a request or a report, or is removed from the capability and from the curated rows that state it. The rule is scoped to these two: `audio` and `file` stay declarable and unsent by decision, and this item does not reopen that pile.

## Evidence

Filled at landing: what ran and where its output is.
