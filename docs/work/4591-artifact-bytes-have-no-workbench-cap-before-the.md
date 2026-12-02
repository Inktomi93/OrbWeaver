---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: B
scores: 1,1,1,2,1
area: server
lane: workbench-fixes
plan: buddy
---

# Artifact bytes have no workbench cap before the child refuses them

## What

`packages/workbench/src/check-protocol.ts:14` and `check-verdict.ts:38` carry artifact bytes with no workbench byte cap; `build` forwards up to the full 16 MiB frame to the child, which only refuses it downstream (`parseBundle` caps trials). The host spends the frame and the child spends the parse before anything says no.

## Why

A boundary enforced only downstream is a boundary a caller can pay to cross; the cap belongs where the bytes first enter, so the refusal is cheap and the reason is the workbench's.

## Done when

The workbench caps artifact bytes at the same number the child enforces (one home), refuses an over-cap artifact before spawning, and a case sends one byte past the cap and asserts a host refusal, not a child parse failure.

## Evidence

Filled at landing: what ran and where its output is.
