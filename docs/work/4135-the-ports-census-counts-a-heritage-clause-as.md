---
kind: tooling
status: open
updated: 2026-11-28
priority: P3
challenge: C
area: tooling
plan: unwired-code
---

# The ports census counts a heritage clause as a concept link

## What

The ports census does not treat an extends clause as a link between two shapes, so PlannedTool extending WireTool read as an unlinked look-alike and was silenced through the distinct-lookalikes registry instead.

## Why

A missed link forces a wrong registry entry, and the registry then hides a real look-alike.

## Done when

A planted interface B extends A copy counts as linked in tests/tooling/unwired/port-census.int.test.ts, red before the fix.

## Evidence

Filled at landing: what ran and where its output is.
