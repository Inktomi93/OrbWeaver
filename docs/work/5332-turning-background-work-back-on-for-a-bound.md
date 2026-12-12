---
kind: bug
status: doing
updated: 2026-12-12
priority: P2
challenge: C
scores: 1,1,1,1,1
area: embeddings
lane: wt/agent-a0ba3a819406e8c06
plan: inference-flow
---

# Turning background work back on for a bound embedder shows the rebuild preview

## What

The connection editor asks `previewEmbedSpaceChange` only when an `EMBED_SPACE_FIELDS` field changes. Since 5316, switching `allowBackground` back on moves the owner's space and queues a full rebuild, but the pane shows no preview or confirm. Source: `reports/lanes/2026-12-11-cn15-connection-p2s.md` draft 1.

## Why

A user starts a full re-index with no cost preview, which every other space-moving edit shows.

## Done when

The pane previews and confirms the flip whenever it moves the space; a CT shows the preview, and the flip that moves nothing shows none.

## Evidence

Filled at landing: what ran and where its output is.
