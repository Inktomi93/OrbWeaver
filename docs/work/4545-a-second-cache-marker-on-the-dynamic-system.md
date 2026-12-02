---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
lane: audit2-server
plan: buddy
---

# A second cache marker on the dynamic system block breaks even at two steps

## What

The measurement lane's follow-up: the dynamic system half (the build's preamble) is uncached. A second marker on that block would cost 764 cold against 552 and break even at about 2.1 steps. It is deliberately not done with 4500, whose ruling keeps the preamble out of the cached static half (940 tokens at 2× against 212 at 1×, break-even 9.4 steps).

## Why

Two different cache placements were measured and ruled differently; without a record, the next reader may fold them together and take the 2.1-step win as licence to move the preamble, which loses on a short build.

## Done when

A marker on the dynamic block is placed where the route supports it, with a case proving a two-step build writes once and reads after, or the item records why a per-block marker is not worth 212 tokens of preamble churn.

## Evidence

Filled at landing: what ran and where its output is.
