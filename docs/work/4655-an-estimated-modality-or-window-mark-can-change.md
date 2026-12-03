---
kind: bug
status: open
updated: 2026-12-03
priority: P1
challenge: S
scores: 3,2,3,3,2
area: inference
plan: model-facts
---

# An estimated-modality or window mark can change an embedding connection's generation id and reindex its corpus

## What

`primitives/embedding-generation`'s `connectionFingerprint` hashes the resolved capability and the folded features into the persisted generation id. The advertised tier supplies `windowEstimated`/`dimsEstimated`, and OpenRouter's mirror is memory until a warm — so after a restart, or after a catalog edit that only changes a mark, the capability folds differently, the generation id moves, search demands a reindex and the next write purges the old vectors. `EMBED_SPACE_FIELDS` assumes only a connection patch can move a space.

## Why

A display-level 'estimated' flag is not a fact about the model, and it must never move a persisted identity. Today a restart can reindex a corpus for a number nobody changed.

## Done when

The generation fingerprint excludes estimation marks (or the advertised inputs are stable across mirror warmth and a mark-only catalog edit), and a case pins an embedding connection's generation id identical with the OpenRouter mirror warm and cold and across a catalog that changes only a mark.

## Evidence

Filled at landing: what ran and where its output is.
