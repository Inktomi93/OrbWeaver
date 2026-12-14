---
kind: work
status: doing
updated: 2026-12-14
priority: P3
challenge: A
scores: 2,3,1,2,1
area: client
lane: wt/agent-a7d058fb772a52417
plan: inference-flow
---

# Corpus and Discovery gating reads are surveyed against the search read that dials the embedder

## What

search.search (`UnifiedResultsRead` in `packages/client/src/features/discovery/components/corpus-search-results.tsx`) dials the embedder for a semantic query and is the single suspending read of the results region. The Corpus surfaces beside it (`SourceTranscript` in `packages/client/src/features/discovery/surfaces/corpus-moment-surface.tsx` and `MomentActions` in `packages/client/src/features/discovery/components/corpus-artifact-context.tsx`, both chat.getMessageWindow suspense reads, and the finder's facet and list reads) were not part of the room, chat list, Home and Config survey. For each, read what mounts in the same tick as a search read and either tag the read that gates the paint through the typed helper in packages/client/src/data/trpc.ts or record that it mounts after the results settle.

## Why

The same batching hazard as the room: a fast read that gates a Corpus paint waits behind an embedder that is slow or down.

## Done when

Each Corpus gating read is listed as tagged through the typed helper with a dom test, or shown to mount after the search results settle, with the reason.

## Evidence

Filled at landing: what ran and where its output is.
