---
kind: bug
status: open
updated: 2026-12-04
priority: P2
challenge: C
scores: 1,0,1,1,1
area: inference
plan: model-facts
---

# The rebuilt package silently drops tool input examples, and the register case only drives the old one

## What

The 4688 register case in `tests/inference-next/parity/register-cases.int.test.ts` imports the old package's fixtures and observes only the old package. A probe shows `packages/inference-next` also drops tool input examples on compatible wires. Drive the register case against both packages and fix the drop in the new one. Review: `reports/code-reviewer/2026-12-04-model-facts-scaffold-parity.md` F3.

## Why

The register exists to prove old differs and new matches; a case that reads only the old column let the port inherit the bug.

## Done when

The register case asserts the old package drops the examples and the new package forwards them or warns by name, and it goes red if the new package drops them silently.

## Evidence

Filled at landing: what ran and where its output is.
