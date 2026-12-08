---
kind: work
status: open
updated: 2026-12-08
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
plan: model-facts
---

# GPT pro mode is a reasoning option on the Responses route

## What

Offer `reasoning.mode: "pro"` on the direct Responses route for the GPT models that accept it, as a stated capability fact. Evidence: `reports/inference-reasoning-audit/2026-12-08-verified.md`, C9.5.

## Why

The probe accepted it, and today pro is reachable only through OpenRouter's separate `-pro` ids.

## Done when

A planner case sends pro mode where the row states it and refuses it by name elsewhere.

## Evidence

Filled at landing: what ran and where its output is.
