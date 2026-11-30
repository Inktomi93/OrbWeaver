---
kind: bug
status: open
updated: 2026-11-30
priority: P2
challenge: C
area: buddy
plan: buddy
---

# Deleting a familiar's session frees its snapshots and stored files

## What

Deleting a session keeps its snapshots and blobs, so once the new per-user workspace caps (`BUDDY_WORKSPACE_CAPS`) are reached the user has no way to free space short of deleting the familiar.

## Why

A cap with no way down locks the familiar out of building for good.

## Done when

Deleting a session removes the snapshots and blobs no other session or fork reaches, the caps count drops, and a case shows a capped user can build again after a delete.

## Evidence

Filled at landing: what ran and where its output is.
