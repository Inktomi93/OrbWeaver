---
kind: work
status: open
updated: 2026-12-13
priority: P3
challenge: B
scores: 1,2,2,1,1
area: server
plan: major-dep-upgrades
---

# isomorphic-git 1.45's own pack bounds merge with the house security patch

## What

The `isomorphic-git` pin stays on 1.44.3. Version 1.45.7 adds its own delta-chain loop check, base-offset bound and inflate-length cap, which overlap the house security patch, and several of its hunks no longer apply. Keep each house guard, or drop it naming the upstream guard that covers it.

## Why

Plugin git installs read untrusted packs; the guards must survive the upgrade, and two layers of overlapping bounds hide which one actually holds.

## Done when

Each house guard is kept or dropped with its covering upstream guard named, the catalog sits on 1.45.x, and the planted malicious-pack cases still fail closed.

## Evidence

Filled at landing: what ran and where its output is.
