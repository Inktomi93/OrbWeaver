---
kind: work
status: open
updated: 2026-12-04
priority: P3
challenge: B
scores: 1,1,1,2,1
area: inference
plan: model-facts
---

# imageReferences and moderated are declared capability fields nothing reads

## What

`generation.imageReferences` is declared and appears in curated rows, and `moderated` is declared and written, and neither has a reader: no request path forwards image references and nothing acts on the moderation flag. The shapes catalogue counts zero reads for both.

## Why

A declared capability with no consumer is the same lie as an image route with no path: it says the product supports something it does not. Either wire it or stop declaring it.

## Done when

Each field either has a reader that changes a request or a report, or is removed from the capability and the rows that state it; a curated row cannot state a capability nothing consumes.

## Evidence

Filled at landing: what ran and where its output is.
