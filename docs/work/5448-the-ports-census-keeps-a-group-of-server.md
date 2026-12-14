---
kind: bug
status: doing
updated: 2026-12-14
priority: P2
challenge: C
scores: 1,1,1,1,1
area: tooling
lane: wt/agent-a5c59b312143b0ec1
plan: unwired-code
---

# The ports census keeps a group of server-only types that only keep each other

## What

The ports census in `tooling/src/unwired/graph/ports.ts` marks a contracts type kept when a staying contracts declaration reads it. A group of server-only types that read each other (`ChatMembership`, `ChatResource`, `AdmittedMembership`, `ToolExecutionData`, `ParticipantRoleState`) is then all kept, with no reader outside the server at the root. It also plans functions out of contracts that a staying reader still needs: `resolveProse`, `resolveProseText`, `resolveSteerFragments` and `resolveProseFrom` (read by `resolveProse`, so the move wrote an upward edge from contracts to the server); helpers that `tooling/` or `scripts/` read, such as `SESSION_COOKIE_NAMES`, `adminUserViewSchema`, `admitFunder`, `isCookieAuthMode`, `OVERLAY_PINNED_KEYS`, `BIND_HOST_KEY`, `PLUGIN_TIER_REGISTRAR`; functions a staying contracts function reads (`carriedAppearanceFromParticipants`, `PORTABLE_BACKUP_FORMAT_VERSION` and its group, `proseOverridesViewSchema`, `spliceProseTokens`); and `defineVersionedConfig`, which shares module state with `tolerantArray`. The move-declarations codemod also writes an upward edge instead of refusing it, and three of its gaps were hand-fixed in the 5178 lane: an arriving import of a name another group moves in the same run, a lost top-level narrowing guard, and arrival into a file that already declares an arriving name.

## Why

A keep with no outside reader at its root leaves server-only types in contracts, against the 5179 ruling.

## Done when

The census keeps a type or function when any reader outside the server, `tooling/` and `scripts/` included, or any staying contracts declaration reaches it through the keep chain; it plans server-only groups together; the codemod refuses an upward edge and handles the three named gaps; each has a census or codemod case.

## Evidence

Filled at landing: what ran and where its output is.
