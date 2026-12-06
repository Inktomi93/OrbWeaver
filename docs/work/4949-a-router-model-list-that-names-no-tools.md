---
kind: bug
status: open
updated: 2026-12-06
priority: P1
challenge: B
scores: 2,1,1,1,1
area: inference
plan: model-facts
---

# A router model list that names no tools states that the model has none

## What

When OpenRouter's, LiteRouter's or NanoGPT's list carries a model row but its tools flag or `supported_parameters` leaves tools out, the advertised tier states `tools: null` (no tools) on that route instead of stating nothing. A curated family row then cannot fill in tools the router will not route.

## Why

The advertised tier states nothing when a router's list omits tools, so a curated family row (qwen, the new open-weights rows) fills in tools on that route. OpenRouter then answers 404, no endpoint supports tool use, and the turn fails rather than going without its tools with a warning.

## Done when

A resolve case on an OpenRouter row whose `supported_parameters` lacks tools, for a family a curated row gives tools, drops the tools with the warning, and a row that lists tools still sends them.

## Evidence

Filled at landing: what ran and where its output is.
