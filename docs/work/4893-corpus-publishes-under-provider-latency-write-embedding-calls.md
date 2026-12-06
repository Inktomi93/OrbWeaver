---
kind: bug
status: open
updated: 2026-12-06
priority: P2
challenge: B
scores: 1,2,1,1,1
area: tests
---

# Corpus publishes under provider latency write embedding calls in a different order

## What

Seen at the server-domains merge (deja:46c4a72e-b143-4127-90fd-269d7193fc55): `tests/support/node/corpus-determinism.int.test.ts` fails because a publish under scripted provider latency writes `embedding_calls` rows with different ids than a plain publish; the rest of the database matches.

## Why

A corpus that is not byte-identical across publishes makes every republish a noisy diff and hides a real ordering dependency in the embedding path.

## Done when

The latency publish is byte-identical to the plain one, with the ordering fixed at its cause in the embedding call path, and the determinism case passes.

## Evidence

Filled at landing: what ran and where its output is.
