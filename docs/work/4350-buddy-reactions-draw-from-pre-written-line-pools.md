---
kind: work
status: open
updated: 2026-11-30
priority: P3
challenge: B
area: buddy
plan: buddy
---

# Buddy reactions draw from pre-written line pools

## What

Write large host pools of lines per event, mood and stat flavour, extendable by pack. Reactions (4330) use a pool line by default at no model cost, and call the model only where the design says it adds value.

## Why

Owner pick from a pet-app survey (codachi).

## Done when

Every buddy event has a pool in a `Record`, so a new event fails `tsc`, and a reaction with the model off still shows a line.

## Evidence

Filled at landing: what ran and where its output is.
