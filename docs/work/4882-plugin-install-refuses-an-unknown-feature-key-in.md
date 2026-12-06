---
kind: bug
status: open
updated: 2026-12-06
priority: P3
challenge: C
scores: 1,1,1,1,1
area: plugins
plan: model-facts
---

# Plugin install refuses an unknown feature key in a manifest

## What

From the keys, planners and resolve lane (deja:46c4a72e-b143-4127-90fd-269d7193fc55): a plugin manifest's provider feature block is parsed with strip mode, so a key the schema does not know, such as an old spelling, is dropped in silence at install and activation.

## Why

A plugin author's stated feature vanishes with no witness, the defect the model-facts plan exists to remove.

## Done when

Install refuses a manifest whose provider features name an unknown key, naming the key and the route; a case per level (server and route).

## Evidence

Filled at landing: what ran and where its output is.
