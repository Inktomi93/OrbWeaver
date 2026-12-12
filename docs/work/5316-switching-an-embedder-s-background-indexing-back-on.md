---
kind: bug
status: doing
updated: 2026-12-12
priority: P2
challenge: B
scores: 1,1,1,1,2
area: embeddings
lane: wt/agent-a0ba3a819406e8c06
plan: inference-flow
---

# Switching an embedder's background indexing back on queues the rebuild a model change needs

## What

`SPACE_PATCH_FIELDS` in `packages/server/src/domain/connection/substrate/embed-space.ts` leaves out `allowBackground`, and `verbs/connections.ts` relies on it, so background off, model changed, background on resolves the owner's embedder to the new model with no rebuild queued until the next boot. Derive the field set from a total classification over `ConnectionFields` so a new vector-affecting field cannot be missed. Source: read-11 report P2-2, L2.

## Why

Search runs against vectors from the old model until a restart, with nothing telling the user.

## Done when

That sequence queues the rebuild, proven red first through the composed root, and adding a connection field without classifying it fails `tsc`.

## Evidence

Filled at landing: what ran and where its output is.
