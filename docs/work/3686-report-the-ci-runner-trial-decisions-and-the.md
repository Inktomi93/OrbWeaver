---
kind: tooling
status: open
updated: 2026-12-13
priority: P3
challenge: D
scores: 0,1,0,0,0
area: ci
plan: ci-and-release-tooling
---

# Report the CI runner trial decisions and the default-branch workflow registration limits

## What

The workflow feedback batch asked for a written report of the runner trial decisions and of the limits on registering a workflow from a non-default branch. No such report exists in docs or reports.

## Why

The next author changing CI runners or adding a workflow repeats the trial without it.

## Done when

A docs path holds the runner trial decisions with the measured reason for each, and the default-branch registration limits with how a new workflow is first run.

## Evidence

Filled at landing: what ran and where its output is.
