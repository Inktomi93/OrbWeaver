---
kind: work
status: open
updated: 2026-12-04
priority: P2
challenge: S
scores: 2,2,3,3,2
area: inference
plan: model-facts
---

# A generation-only cross-route fact stage, fed by the persisted OpenRouter snapshot

## What

A fact stated by another route is available to this one only if something copies it, and nothing does: a direct route with no list falls to an estimate while a router states the number. The stage must be generation-only (embedding and rerank capability is hashed into the persisted generation id, so a copy or an estimation mark would move a live space), read one source (the persisted `catalog:openrouter` snapshot), sit below `curated`, copy `contextTrained` and the maximum input, take an output cap only from a model-level source, take modalities only onto a row that is not `auth: endpoint`, and keep marks out of the hash.

## Why

This is the case the plan exists for: a model newer than any pattern, on a route that states no window, where the router already stated one. It has to be narrow enough to be safe and broad enough to matter.

## Done when

The stage exists in the fold below `curated`; a generation fact only the router states resolves on a direct route after a restart with a cold mirror, with its source named; the same fact on the router's route still uses the advertised value; a curated cite still outranks it; an embedding connection's generation id is identical warm and cold and across a mark-only catalog edit; and no output cap is taken from `top_provider`.

## Evidence

Filled at landing: what ran and where its output is.
