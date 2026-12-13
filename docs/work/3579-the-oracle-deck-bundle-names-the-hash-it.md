---
kind: bug
status: open
updated: 2026-12-13
priority: P3
challenge: C
scores: 1,0,0,1,1
area: plugin
plan: checked-law
---

# The Oracle Deck bundle names the hash it implements

## What

`bundles/oracle-deck/main.ts` says FNV-1a. The code is a base-31 polynomial hash mod 2^31-1 (`HASH_MULTIPLIER = 31` and `hashOf`). The bundle README (`bundles/oracle-deck/README.md`) says FNV-class under "Honest gaps" and still invites a recompute under "The commit-and-reveal mechanism". Rename the algorithm in both files so a recompute implements the real one.

## Why

A player who takes the invite and implements FNV-1a fails the fairness check against a correct deck.

## Done when

The header and the README name the same algorithm the code runs, with its constants, and the recompute instructions reproduce a deck.

## Evidence

Filled at landing: what ran and where its output is.
