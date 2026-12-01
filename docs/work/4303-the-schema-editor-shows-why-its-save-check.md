---
kind: work
status: open
updated: 2026-12-01
priority: P2
challenge: B
scores: 2,1,1,2,0
area: refinery
plan: unwired-code
---

# The schema editor shows why its save check refuses a description

## What

Show the save schema's issue for `SchemaDraft.description` on the schema editor's description field.

## Why

The save check refuses a description value, and the user never sees the reason.

## Done when

A CT drives an invalid description and shows the refusal on that field, and the unwired graph row for `SchemaDraft.description` clears.

## Evidence

Filled at landing: what ran and where its output is.
