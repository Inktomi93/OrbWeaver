---
kind: bug
status: open
updated: 2026-12-04
priority: P2
challenge: C
scores: 1,1,1,1,1
area: inference
plan: model-facts
---

# The Anthropic body sends a 64000 output cap where the route declares 8192

## What

In the parity request cell, the Anthropic body carries `max_tokens: 64000` while the fixture's route declares an 8192 maximum output. Find which value the planner reads (the declared cap, a curated vendor maximum, or a default) and whether a declared cap is overridden. Source: lane report `reports/lanes/2026-12-04-parity-expected-column.md`.

## Why

A declared output cap that the body ignores is a stated fact with no witness, the defect this plan exists to delete.

## Done when

The body's `max_tokens` follows the resolved output cap with the declared value winning where stated, with a case, or the investigation shows the fixture declares no cap and the 64000 is the resolved value, recorded with evidence.

## Evidence

Filled at landing: what ran and where its output is.
