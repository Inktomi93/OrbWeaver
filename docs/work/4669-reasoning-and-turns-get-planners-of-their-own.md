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

# Reasoning and turns get planners of their own, and the backends stop spelling them

## What

Structured output, cache, sampling and imaging already follow one plan/send split: a pure planner returns the one request this route can carry or every reason it cannot, provider differences are wire-level tables and features data, and the backend sends the plan. Reasoning and request shape have no planner: their spellings live in `applied-effort`, the feature block and the history builders, and per-provider prose decides them at send time.

## Why

Every axis without a planner becomes a place a new provider adds a branch. Reasoning and turns are the two the shape catalogues found leaking, so they are the ones to extract before a new provider or route lands.

## Done when

A reasoning planner and a request-shape planner each return a plan or named reasons, use `Record<Wire, …>` tables that fail `tsc` on a new wire, read only the folded capability and features, and are called by the roles/funnel; the backends contain no per-provider reasoning or turn spelling; cases pin each wire's mapping and a refusal.

## Evidence

Filled at landing: what ran and where its output is.
