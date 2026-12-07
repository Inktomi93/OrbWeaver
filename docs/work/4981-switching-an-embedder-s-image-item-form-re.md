---
kind: bug
status: open
updated: 2026-12-07
priority: P2
challenge: B
scores: 1,1,2,1,1
area: server
plan: model-facts
---

# Switching an embedder's image item form re-indexes its image library

## What

From the identity re-review: `imageItem` is marked as not defining the vector space (`EMBED_LEAF_DEFINES_SPACE`), but on the `embedding-items` route it decides the request shape, `content-object` against `part-array`. Switching the form moves neither the current nor a legacy fingerprint. Review each leaf in `EMBED_LEAF_DEFINES_SPACE` against what it changes in the request, mark `imageItem` as space-defining for the image task, and keep legacy acceptance intact.

## Why

A library built with one image form keeps serving after the form changes, so its vectors no longer match new queries.

## Done when

A form switch moves an image library's identity, a text library stays put, every leaf in the table has its reason, and legacy fixtures stay accepted.

## Evidence

Filled at landing: what ran and where its output is.
