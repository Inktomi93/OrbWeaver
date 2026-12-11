---
kind: bug
status: open
updated: 2026-12-11
priority: P3
challenge: C
scores: 1,1,0,1,1
area: inference
---

# forget(undefined) clears the lexicon memory but leaves the snapshot store against its contract

## What

`openai-compat/tokens.ts` forget takes the all-servers branch (undefined base url) by deleting held keys but calls `snapshotStore.deletePrefix` only when a prefix exists, while `contract.ts` promises forgetting happens "in memory and in the store". A probe with the real createTokenLexicon and a counting stub showed the word coming back undialled after forget(undefined) (store keys unchanged, refetch counted), with a control proving the baseUrl branch does reach the store. Latent: every current caller passes a concrete url.

## Why

A half-kept promise on a declared door; the first caller that passes undefined gets forgotten words resurrected from the store with no diagnostic.

## Done when

Either complete the store deletion for the undefined branch (`deletePrefix("")` if the port admits an empty prefix — verify SettingsKvPort semantics — else enumerate-and-delete), or narrow the contract doc to one server and say why. The probe becomes a planted test in both directions.

## Evidence

Filled at landing: what ran and where its output is.
