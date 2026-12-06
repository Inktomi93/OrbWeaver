---
kind: work
status: open
updated: 2026-12-06
priority: P2
challenge: B
scores: 2,2,1,1,1
area: inference
plan: model-facts
---

# OpenRouter capability folds the per-upstream endpoint list

## What

From the OpenRouter docs diff (deja:46c4a72e-b143-4127-90fd-269d7193fc55): `GET /models/{author}/{slug}/endpoints` returns, per upstream, `supported_parameters`, `supports_tool_choice`, `supports_implicit_caching`, quantization and output caps, and we read only the model-level union. A probe showed Sonnet 5.5 refuses forced tool choice on every upstream and Opus 5's Bedrock upstream lacks structured outputs. This is the data answer to how a Claude model and an OpenAI model differ on OpenRouter.

## Why

The model-level union claims what some upstreams refuse, so a turn can be sent with a feature its upstream drops.

## Done when

An advertised reader takes the per-endpoint list; facts fold to what every upstream supports unless the route pins an upstream, then to that upstream's; cases for Sonnet 5.5 forced choice and Opus 5 on Bedrock.

## Evidence

Filled at landing: what ran and where its output is.
