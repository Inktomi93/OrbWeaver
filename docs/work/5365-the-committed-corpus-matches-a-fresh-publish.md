---
kind: tooling
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,0,1,1
area: tests
---

# The committed corpus matches a fresh publish

## What

The committed corpus on main was stale against the card-atlas bundle until iw24 republished it. Add a check that the committed corpus matches a fresh `pnpm corpus:publish` on its inputs, beside the freshness gate tf23 added. Source: `reports/lanes/2026-12-12-iw24-inference-wire-p3s.md` draft 5.

## Why

A stale corpus makes corpus-backed cases answer from old data with no red.

## Done when

The check fails on a corpus published before a change to its inputs and passes after a republish.

## Evidence

Filled at landing: what ran and where its output is.
