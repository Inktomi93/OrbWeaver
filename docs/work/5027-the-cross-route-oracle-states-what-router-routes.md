---
kind: work
status: doing
updated: 2026-12-07
priority: P3
challenge: B
scores: 1,2,1,1,1
area: inference
lane: wt/agent-a6f5acd1bd010d8eb
plan: model-facts
---

# The cross-route oracle states what router routes send per turn

## What

State the expected sent values per turn for the OpenRouter, NanoGPT and LiteRouter routes in the cross-route expected table, from one model-listing read with network access.

## Why

The oracle now states direct routes only; the router routes skip the thinking and tool-choice turns until their per-turn facts are read from the vendor listing.

## Done when

Every router route runs every turn in the offline replay with stated values, and a planted wrong conflict row turns a router case red.

## Evidence

Filled at landing: what ran and where its output is.
