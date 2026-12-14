---
kind: bug
status: open
updated: 2026-12-14
priority: P2
challenge: C
scores: 1,1,1,1,1
area: tooling
plan: unwired-code
---

# The ports census keeps a group of server-only types that only keep each other

## What

The ports census in `tooling/src/unwired/graph/ports.ts` marks a contracts type kept when a staying contracts declaration reads it. A group of server-only types that read each other (`ChatMembership`, `ChatResource`, `AdmittedMembership`, `ToolExecutionData`, `ParticipantRoleState`) is then all kept, with no reader outside the server at the root. It also plans `resolveProse`, `resolveProseText` and `resolveSteerFragments` into server primitives, an upward edge into `domain/rpg`, though the client computes them.

## Why

A keep with no outside reader at its root leaves server-only types in contracts, against the 5179 ruling.

## Done when

The census keeps a type only when a reader outside the server reaches it through the keep chain, plans server-only groups together, keeps the prose functions in contracts, and a census case covers each.

## Evidence

Filled at landing: what ran and where its output is.
