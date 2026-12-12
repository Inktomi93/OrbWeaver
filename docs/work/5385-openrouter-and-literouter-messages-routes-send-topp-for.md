---
kind: bug
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
plan: inference-flow
---

# OpenRouter and LiteRouter Messages routes send topP for a model that takes it

## What

After 5375, OpenRouter and LiteRouter keep the Messages protocol default and withhold `topP` beside `temperature` for any model on that route, including a non-Claude id. Probe whether either router serves a non-Claude model on its Messages route; if it does, state the carriage per model family so `topP` rides where the model takes it. Source: `reports/lanes/2026-12-12-iu28-inference-review-remainders.md`.

## Why

A sampler the user set is withheld for a model that would honor it.

## Done when

A case shows a non-Claude model on a router's Messages route sends `topP` beside `temperature`, or the probe records that the route serves only Claude.

## Evidence

Filled at landing: what ran and where its output is.
