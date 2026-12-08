---
kind: bug
status: open
updated: 2026-12-08
priority: P2
challenge: B
scores: 1,1,2,1,1
area: inference
plan: model-facts
---

# OpenAI pro and codex ids state their effort levels

## What

Add curated reasoning rows for o1-pro, o3-pro and the gpt-5.1 and 5.2 codex ids with the levels each accepts. Evidence: `reports/inference-reasoning-audit/2026-12-08-verified.md`, C5.

## Why

Direct OpenAI never sends an effort on these ids, and OpenRouter offers every level: o3-pro answers `xhigh` with a 400.

## Done when

A planner case per id sends only accepted levels on direct and OpenRouter, and an unaccepted level clamps with a warning.

## Evidence

Filled at landing: what ran and where its output is.
