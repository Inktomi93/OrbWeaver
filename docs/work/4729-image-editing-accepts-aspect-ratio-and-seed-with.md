---
kind: bug
status: open
updated: 2026-12-04
priority: P3
challenge: C
scores: 1,0,0,1,1
area: inference
plan: model-facts
---

# Image editing accepts aspect ratio and seed with no caller and no case

## What

`imagery/contract/params.ts` and `imagery/verbs/edit-image.ts` gained ratio and seed, but no caller sets them and removing the pass-through leaves every case green. Add a case through the edit door, or remove the fields from the edit path. Source: `reports/code-reviewer/2026-12-04-model-facts-fix-train.md`.

## Why

An untested pass-through can break without a witness.

## Done when

A case through the image edit door carries ratio and seed or warns by name, and goes red when the pass-through is removed; or the fields are gone from the edit path.

## Evidence

Filled at landing: what ran and where its output is.
