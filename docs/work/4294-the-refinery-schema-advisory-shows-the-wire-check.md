---
kind: bug
status: open
updated: 2026-12-01
priority: P3
challenge: B
scores: 2,1,1,2,0
area: refinery
plan: unwired-code
---

# The refinery schema advisory shows the wire check's limit violations

## What

Make the refinery schema advisory (`schema-advisory.ts`) show each `WireSchemaCheck.violations` entry (`packages/contracts/src/inference/wire-limits.ts`), so the user sees which provider limit a schema breaks.

## Why

The violations are computed and thrown away; the advisory reads only `wire`.

## Done when

A schema past a provider limit shows the named violations in the advisory, with a CT, and the graph reports no row.

## Evidence

Filled at landing: what ran and where its output is.
