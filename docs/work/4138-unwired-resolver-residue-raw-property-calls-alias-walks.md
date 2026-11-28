---
kind: tooling
status: doing
updated: 2026-11-28
priority: P3
challenge: B
area: tooling
lane: claude-b
plan: unwired-code
---

# Unwired resolver residue: raw property calls, alias walks and name-text matches

## What

Resolver residue the graph still reads around the Resolver: raw getPropertyOfType sites, alias-following done three ways, union-slots' symbol lookups, and the params relaysOwnName and writtenKey matchers that match by name text.

## Why

Each bypass is a place the tool's name-to-member answers can disagree with the resolver's.

## Done when

Each site routes through the Resolver or carries the reason it cannot, a red-first case covers each moved site, and a scoped drift run lists every row that moves.

## Evidence

Filled at landing: what ran and where its output is.
