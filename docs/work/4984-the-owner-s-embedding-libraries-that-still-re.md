---
kind: work
status: open
updated: 2026-12-07
priority: P2
challenge: C
scores: 1,1,1,1,1
area: server
plan: model-facts
---

# The owner's embedding libraries that still re-index on upgrade are named from real data

## What

Owner approved (deja:61275a0a-0c69-4e70-a7df-96caa953232b): copy the production database to scratch (db, wal and shm together), read only embed generations, targets and each embed-bound connection's provider, model and declared or detected features, never credentials, sessions, chats or cards, and run the production `storedGenerationServes` over every stored generation. Report each library that is not accepted with its reason, cover a whole provider class from the frozen v0.7.1 table where derivable, then delete the copy.

## Why

The legacy acceptance was built from fixtures; only the owner's real rows show which libraries still re-index once on upgrade.

## Done when

A count of accepted and refused real generations with reasons, any derivable provider class covered by a red-first case, and the copy deleted.

## Evidence

Filled at landing: what ran and where its output is.
