---
kind: work
status: open
updated: 2026-12-03
priority: P3
challenge: B
scores: 1,1,1,2,1
area: inference
plan: model-facts
---

# The first boot after the identity change re-derives stored embedding ids and reindexes each owner once, silently

## What

The generation identity now hashes only space-defining facts, which is what stops a warm/cold mirror or a mark-only catalogue edit from moving a space. Stored ids were minted under the old hash, so the first boot after the upgrade re-derives them at boot, search and resolve, and each owner's corpus is re-indexed once. There is no user action and therefore no `reindexNeedsConfirm`; the old hash mixed warmth-dependent values and cannot be reconstructed, so a legacy-id compatibility path is refused.

## Why

A one-time re-index is the right price for a deterministic identity, but it is a corpus rewrite the owner did not ask for. It should be stated where an upgrade is read and where the boot log is watched, not discovered as slow search or a spend line.

## Done when

The upgrade's one-time re-index is stated in the release notes or an upgrade note and named in the boot log when it happens, with the number of spaces re-derived; a second boot does nothing.

## Evidence

Filled at landing: what ran and where its output is.
