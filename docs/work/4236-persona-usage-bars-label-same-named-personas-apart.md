---
kind: bug
status: doing
updated: 2026-11-29
priority: P3
challenge: C
area: stats
lane: wt/agent-af28ea34a72292b0f
plan: unwired-code
---

# Persona usage bars label same-named personas apart

## What

personaBarItems labels bars by persona name only (`packages/client/src/features/stats/lib/analytics-view-model.ts`); personas have no unique name constraint (`packages/db/src/schema/persona.ts`).

## Why

Two personas with one name draw one label, the same defect 4233 fixed for character momentum bars.

## Done when

The persona bars label through id-based disambiguation, and a red-first test shows two same-named personas with distinct labels.

## Evidence

Filled at landing: what ran and where its output is.
