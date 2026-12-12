---
kind: tooling
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,0,0,1,1
area: inference
plan: typed-enforcers
---

# PLANNED_BODY_KEY joins the vocabulary homes

## What

`PLANNED_BODY_KEY` is a vocabulary constant with no row in `VOCABULARY_HOMES`, so a second spelling of it is not refused. Add its row. Source: `reports/lanes/2026-12-12-cs27-seams.md` drafts.

## Why

A vocabulary constant outside the homes table can be respelled without a finding.

## Done when

`PLANNED_BODY_KEY` has a `VOCABULARY_HOMES` row and a planted second spelling fails its rule.

## Evidence

Filled at landing: what ran and where its output is.
