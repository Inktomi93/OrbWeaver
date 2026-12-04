---
kind: work
status: open
updated: 2026-12-04
priority: P2
challenge: A
scores: 2,2,2,3,2
area: inference
plan: model-facts
---

# Parity between the two packages is a harness, not a judgement call

## What

The swap needs proof that the new package behaves as the old one does for everything the old one already did. The conformance fixtures under `tests/inference/conformance/` run against both packages, and a differential harness drives one request through each and compares the resolved capability values and the captured wire body — wire capture already exists in `backends/v4/` and `wire-capture.ts`. Behaviour that is new cannot be compared, so the record's provenance, the selector and the planners are proven by their own cases and the harness says so rather than faking a counterpart.

## Why

A side-by-side build is only safe if parity is measured. Without it the swap is a hope, and a difference nobody looked for ships as a silent regression the old package would not have made.

## Done when

One command runs the conformance fixtures under `tests/inference/conformance/` against both packages and reports a per-fixture diff; a differential harness compares **resolved values and captured wire bodies** for a **declared matrix** of routes and tasks, with the matrix a table in the case file. **Three columns, not two**: where a primary source states the expected body — a vendor field, an SDK type, or a dated live observation — both implementations are asserted against it and it wins; where none exists the case says "parity only, unverified" rather than inventing an oracle. A **divergence register** holds every fixture where the old implementation is known to be wrong (4660, 4663, 4675, 4688, 4689, 4691, 4692), each asserting that old differs and new matches, so parity passing on one of them fails the case. Every other difference is fixed or listed with the reason it is intended, and a stage that cites a count produces its own count rather than quoting the plan.

## Evidence

Filled at landing: what ran and where its output is.
