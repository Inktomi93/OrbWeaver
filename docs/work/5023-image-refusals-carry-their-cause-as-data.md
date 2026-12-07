---
kind: work
status: doing
updated: 2026-12-07
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
lane: wt/agent-a6f5acd1bd010d8eb
plan: model-facts
---

# Image refusals carry their cause as data

## What

Have `requireImagePlan` return structured causes instead of joined prose.

## Why

The refusal cause is joined into a sentence, so no caller can read which rule refused.

## Done when

A case through the image verb states the cause, proved red first.

## Evidence

Filled at landing: what ran and where its output is.
