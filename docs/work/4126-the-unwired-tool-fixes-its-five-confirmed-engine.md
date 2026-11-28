---
kind: tooling
status: open
updated: 2026-11-28
priority: P2
challenge: A
area: tooling
plan: unwired-code
---

# The unwired tool fixes its five confirmed engine bugs and keeps one home per helper

## What

The same review confirmed by hand: coverage.ts merges browser and server maps by path so server overwrites browser; open-sends treats x && row as consuming row; open-sends usesOf walks into nested functions and counts object keys; graph/variance.ts caches a generic walked mid-cycle with a partial answer; the unions, shapes, dom and removed-keys verbs build the full graph and use only world(). It also found five unwrap variants, three property-by-name helpers, returnsOf five times, isFunctionLike, sameNode and SyntaxRole declared more than once, and four nodeKey formats.

## Why

Each bug reports live code as dead or dead code as live, and the copied helpers drift apart.

## Done when

Each bug has a red-first case and is fixed (coverage-convert's Object.assign merges included); each copied helper has one home imported everywhere; the lazy verbs skip the full graph build with their output unchanged; pnpm test:tools tests/tooling/unwired passes.

## Evidence

Filled at landing: what ran and where its output is.
