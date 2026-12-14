---
kind: bug
status: doing
updated: 2026-12-14
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
lane: wt/agent-a7d058fb772a52417
plan: inference-flow
---

# A serving-tag overlay holds against a measured base-model row

## What

Serving-tag overlays apply at the curated tier, so a measured row for the base model would outrank an overlay such as `:thinking` forced on. No such measured row exists today.

## Why

A measurement of the base model would silently undo the variant's stated change.

## Done when

An overlay applies after the measured tier, or a measured row is per serving, with a case.

## Evidence

Filled at landing: what ran and where its output is.
