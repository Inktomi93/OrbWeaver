---
kind: work
status: open
updated: 2026-12-01
priority: P3
challenge: B
scores: 2,1,1,2,0
area: chat
plan: unwired-code
---

# A host can see a past turn's macros

## What

Show the stored turn macro slice that `VariantWireView.macros` carries on a screen a host can open for a past turn, such as the message's turn details.

## Why

Split from 1973: the slice is stored and sent and no client screen reads it.

## Done when

A host opening a past turn's details sees the macros that turn resolved, with a CT, and the graph reports no `VariantWireView.macros` row.

## Evidence

Filled at landing: what ran and where its output is.
