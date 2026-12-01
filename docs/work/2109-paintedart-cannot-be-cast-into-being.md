---
kind: tooling
status: open
updated: 2026-12-01
priority: P3
challenge: C
scores: 2,1,0,0,1
area: tests
plan: typed-enforcers
---

# PaintedArt cannot be cast into being

## What

A cast of an empty object to PaintedArt still compiles; a branded unique symbol minted by the witness alone would close that.

## Why

A forgeable witness proves nothing about painted art.

## Done when

Every cast to a brand shape outside its minter fails lint, with a plant row in the lint tests for each spelling the rule refuses; a compile failure is ruled out because an empty object cast compiles for every brand shape.

## Evidence

Filled at landing: what ran and where its output is.
