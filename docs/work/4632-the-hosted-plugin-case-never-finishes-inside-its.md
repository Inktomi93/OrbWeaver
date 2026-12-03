---
kind: bug
status: doing
updated: 2026-12-03
priority: P2
challenge: A
scores: 2,2,2,2,2
area: tests
lane: hosted-budget
plan: buddy
---

# The hosted plugin case never finishes inside its budget, so the hosted side is unjudged

## What

The live plugin case on a hosted model ends `buddy-build-still-running` at the case's ceiling (the scorecard lane measured it at the full three hundred seconds), which is the instrument's own outcome rather than a model verdict. The local side passes in half a minute; the hosted side has never judged a build.

## Why

The matrix's shape is one route per cell, and the hosted cells are the ones without a local engine. Leaving the case unable to finish means the hosted half of the product is measured on everything except the thing it is for.

## Done when

A hosted plugin build is judged on host facts inside the case's budget — either the case is split so authoring and install/enable are separate judgments, or the budget fits a hosted build — and a still-running result is reported as a distinct outcome, never as a pass or a model failure.

## Evidence

Filled at landing: what ran and where its output is.
