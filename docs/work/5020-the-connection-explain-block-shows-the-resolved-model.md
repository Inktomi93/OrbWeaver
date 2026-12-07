---
kind: work
status: open
updated: 2026-12-07
priority: P2
challenge: C
scores: 1,1,1,1,1
area: client
plan: model-facts
---

# The connection explain block shows the resolved model, route and why a count is estimated

## What

Show `CapabilityExplanation.model` and `.route` in the explain block, and carry the estimated reason of the quad-chars token count on the explanation.

## Why

The explanation carries both facts and the counter knows the count is an estimate, but the explain view reads only the mechanism, so a user cannot see which model and route a fact came from.

## Done when

A CT shows each, proved red first.

## Evidence

Filled at landing: what ran and where its output is.
