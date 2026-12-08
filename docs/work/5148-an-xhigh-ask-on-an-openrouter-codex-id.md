---
kind: bug
status: open
updated: 2026-12-08
priority: P3
challenge: B
scores: 1,2,1,1,1
area: inference
plan: model-facts
---

# An xhigh ask on an OpenRouter codex id keeps its Responses route

## What

Find why an `xhigh` effort on `openai/gpt-5.1-codex` over OpenRouter moves the turn from the Responses route to chat completions, and fix it or record the reason. Evidence: the side note in `reports/inference-reasoning-audit/2026-12-08-verified.md`.

## Why

A route change the user did not pick can drop features the Responses route carries.

## Done when

A route-choice case shows the turn on its route with the reason, or the planner keeps it on Responses.

## Evidence

Filled at landing: what ran and where its output is.
