---
kind: work
status: open
updated: 2026-12-06
priority: P2
challenge: B
scores: 2,1,2,1,1
area: inference
plan: model-facts
---

# Embedding generation identity hashes only the features that define a vector space

## What

Switch `connectionFingerprint` and `vectorSpaceFingerprint` (`packages/server/src/primitives/embedding-generation/index.ts`) from hashing the whole resolved `features` object to a closed list of space-defining keys, with a reason per key. Price (`features.pricing`, whether curated, advertised or user-declared) is never one of them. Accept each stored generation's old id at resolve, so existing libraries keep their vectors with no re-embed. Then restore the Gemini embedding price rows the Google lane withdrew from 4917 to avoid a re-index.

## Why

Any new key on a built-in provider row re-indexes every embedder on that provider today: vectors are deleted and search is refused until the rebuild ends. The wave hit this twice (NanoGPT `imageEmbedApi`, Google `forbiddenIsNotCredentialVerdict`) and had to route around it. Tier-3b-Providers §9 requires stored generation identities to stay unchanged, which the old-id acceptance keeps.

## Done when

Adding an unrelated feature key leaves every fingerprint unchanged, a stored library from before the switch keeps its vectors and serves search with no re-embed, and Cohere's input change still moves its space.

## Evidence

Filled at landing: what ran and where its output is.
