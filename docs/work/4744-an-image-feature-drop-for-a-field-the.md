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

# An image-feature drop for a field the request did not state vanishes at a runtime check

## What

`packages/server/src/domain/imagery/verbs/image-provider-ops.ts` returns no warning when a drop names a field the request did not state, because the infra warning's `value` in `packages/contracts/src/inference/warnings.ts` is a plain string with no tie to the field. Type `value` per field so the impossible case cannot compile, then remove the runtime branch. Source: `reports/code-reviewer/2026-12-04-model-facts-p3-wire-notice.md`.

## Why

A runtime check standing in for a type can silently drop a warning if the impossible case ever happens.

## Done when

The drop warning's value is typed per field, the empty-return branch is gone, and `tsc` refuses a drop whose value does not match its field.

## Evidence

Filled at landing: what ran and where its output is.
