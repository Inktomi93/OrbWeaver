---
kind: work
status: open
updated: 2026-12-05
priority: P3
challenge: C
scores: 1,1,0,1,1
area: inference
plan: model-facts
---

# Parallel tool-call control is still decided in each backend

## What

After 4759, the parallel tool-call switch is still spelled per backend rather than proposed by the tools planner. Move it into `plan/tools.ts` as part of the tools option, with a per-wire row. Source: the 4759 lane report.

## Why

A tools decision outside the tools planner is the decision 9 defect the planner exists to remove.

## Done when

The tools planner owns parallel tool-call control with a case per wire, and no backend decides it, shown by a survey.

## Evidence

Filled at landing: what ran and where its output is.
