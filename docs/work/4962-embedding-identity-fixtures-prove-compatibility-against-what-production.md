---
kind: bug
status: open
updated: 2026-12-07
priority: P2
challenge: B
scores: 1,1,2,1,1
area: inference
plan: model-facts
---

# Embedding identity fixtures prove compatibility against what production stored

## What

From the client2 lane: the built-in "stored before narrowing" identity fixtures hash a resolved connection with an api, not the production snapshot the stored generation was computed from, so they may not prove old libraries are accepted. Re-derive each fixture from the pre-narrowing code at c5033fc40b through the production resolve path. Also make a room member's generation that its own resolve has not yet adopted keep matching after the searcher's resolve rewrites the fingerprint.

## Why

If the fixtures prove the wrong input, an owner's real library can still be re-indexed or refused, which the owner ruled must not happen; and a shared room can lose a member's documents until that member resolves again.

## Done when

Each fixture comes from the pre-narrowing production path and its acceptance case passes, and a room case shows the member's documents still match after the searcher's rewrite.

## Evidence

Filled at landing: what ran and where its output is.
