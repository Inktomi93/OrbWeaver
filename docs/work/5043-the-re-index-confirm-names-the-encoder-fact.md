---
kind: work
status: open
updated: 2026-12-07
priority: P2
challenge: B
scores: 2,1,1,1,2
area: embeddings
plan: model-facts
---

# The re-index confirm names the encoder fact that moves the library

## What

Store each generation's space facts on `embed_generations` at mint (a new column, migration on main), have the move proof diff the prior and proposed leaves, carry the moved leaves with their reasons on the target-move preview, and render each reason in the re-index confirm.

## Why

Every leaf states why it is part of the vector space, but the move proof compares generation ids only, so a user asked to rebuild a library is never told which encoder fact changed; the prior side keeps only a fingerprint.

## Done when

A re-bind and an in-place edit that move a leaf each show that leaf's reason in the confirm, pinned by a composed-root case and a CT, proved red.

## Evidence

Filled at landing: what ran and where its output is.
