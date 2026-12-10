---
kind: bug
status: open
updated: 2026-12-10
priority: P2
challenge: C
scores: 1,1,1,1,1
area: client
plan: model-facts
---

# The add dialog detects the server again when a model is picked

## What

In the connection add dialog, picking a model re-runs server detection, so a llama-swap-fronted vLLM pre-selects vLLM exactly as the saved editor shows for the same URL and model (5096).

## Why

UX review found the add dialog keeps 'OpenAI-compatible API (the basics)' for a llama-swap-fronted vLLM with the lane ready and the model picked, while the editor says 'Detected: vLLM' (`reports/ux-reviewer/2026-12-09-inference-wrapup-surfaces.md`, surface 1c).

## Done when

Adding a connection to a llama-swap URL and picking a vLLM-served model pre-selects vLLM in the dialog, proved by a CT that drives the pick and goes red on the old behavior.

## Evidence

Filled at landing: what ran and where its output is.
