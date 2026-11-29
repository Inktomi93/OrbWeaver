---
kind: bug
status: doing
updated: 2026-11-29
priority: P3
challenge: C
area: export
lane: wt/agent-a99deab098b100b12
plan: unwired-code
---

# A library export with an unreadable settings blob names the row

## What

A library export whose settings blob does not parse throws at `asset-refs.ts:146` with no row named.

## Why

The user sees a failed export with nothing to fix; the export should report which row it could not read and carry on or stop with that name.

## Done when

An export over a planted unreadable settings blob reports that row by name, with a red-first test through the export route.

## Evidence

Filled at landing: what ran and where its output is.
