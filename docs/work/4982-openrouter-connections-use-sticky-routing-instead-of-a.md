---
kind: work
status: open
updated: 2026-12-07
priority: P2
challenge: B
scores: 2,1,1,1,1
area: inference
plan: model-facts
---

# OpenRouter connections use sticky routing instead of a single upstream pin

## What

Owner ruling (deja:61275a0a-0c69-4e70-a7df-96caa953232b): drop the single-upstream `provider.order` pin OpenRouter connections send and use OpenRouter's sticky provider routing, so a conversation stays on one upstream for cache hits and fails over when it is down. Read `docs/law/openrouter-api-surface.md` for the routing fields; keep any pin the user set by hand.

## Why

A hard pin fails every turn when that one upstream is down, while sticky routing keeps the cache benefit the pin was for.

## Done when

An OpenRouter turn sends the sticky routing fields and no default pin, a user-set pin still goes out, and a live probe shows the second turn landing on the first turn's upstream.

## Evidence

Filled at landing: what ran and where its output is.
