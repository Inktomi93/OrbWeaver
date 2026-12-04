---
kind: work
status: open
updated: 2026-12-04
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
plan: model-facts
---

# The catalog still parses an `isModerated` flag nothing reads

## What

4662 removed `generation.moderated` from the capability and the rows, but `packages/inference/src/catalog/openrouter.ts:38,138` and `packages/contracts/src/inference/catalog.ts:45` still parse `is_moderated` off the vendor list into a field no reader consumes. The removal stopped one layer short of the boundary that produces it.

## Why

This is the same defect 4662 exists to delete, one layer down: a declared shape with no consumer. Leaving it means the next author sees a moderated flag in two homes and assumes one of them is doing work.

## Done when

The vendor field is either read by something that acts on it or is no longer parsed into a typed field; a case over a catalog row carrying it shows the choice, and no capability leaf or adapter field remains without a reader.

## Evidence

Filled at landing: what ran and where its output is.
