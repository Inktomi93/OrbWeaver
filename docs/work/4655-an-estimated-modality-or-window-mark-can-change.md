---
kind: bug
status: doing
updated: 2026-12-03
priority: P1
challenge: S
scores: 3,2,3,3,2
area: inference
lane: inference-resolution
plan: model-facts
---

# An estimated-modality or window mark can change an embedding connection's generation id and reindex its corpus

## What

`primitives/embedding-generation`'s `connectionFingerprint` hashes the resolved capability and the folded features into the persisted generation id. A user changing the model is supposed to move it — `EmbedSpaceChangePreview` and `reindexNeedsConfirm` warn and name what re-indexes. The bug is a move with no user action: the advertised tier supplies `windowEstimated`/`dimsEstimated`, and OpenRouter's mirror is memory until a warm, so after a restart or a catalog edit that only changes a mark the capability folds differently, the generation id moves, and a corpus reindexes behind the user's back. `EMBED_SPACE_FIELDS` assumes only a connection patch can move a space.

## Why

A display-level 'estimated' flag is not a fact about the model, and it must never move a persisted identity. Today a restart can reindex a corpus for a number nobody changed.

## Done when

Estimation marks never enter the generation fingerprint (the advertised inputs are stable across mirror warmth, or the marks are excluded), and a case pins an embedding connection's generation id identical with the OpenRouter mirror warm and cold and across a catalog that changes only a mark — while a real model change still produces `reindexNeedsConfirm` naming what re-indexes.

## Evidence

Filled at landing: what ran and where its output is.
