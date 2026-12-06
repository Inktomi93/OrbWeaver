---
kind: work
status: open
updated: 2026-12-06
priority: P3
challenge: B
scores: 2,2,1,1,1
area: inference
plan: model-facts
---

# LiteRouter leftovers: Claude finish reasons and the minimum plan

## What

(a) Map a Claude id's `finish_reason: "end_turn"` and `max_tokens` to stop and length on the LiteRouter chat route; `@ai-sdk/openai-compatible` maps any unknown value to `other` and nothing in `packages/inference/src/backends/openai-compat` or `backends/v4` maps `end_turn`. (b) Read `minimum_tier` in `literouterRowSchema` (`packages/inference/src/catalog/endpoint.ts:373-405`) and show the minimum plan beside the model; do not filter, because the plan is per account and unknown to us.

## Why

(a) Live, Claude ids return `end_turn`, so a finished reply reads as an unknown stop; `max_tokens: 3` on one Claude id also wrote 43 tokens. (b) The list does not filter by plan and every live row carries `minimum_tier`, so a Basic user can pick an Elite model; the refusal shape is unprobed because the probe account is on the top plan (`docs/law/literouter-api-surface.md`, <https://docs.literouter.com/endpoints>).

## Done when

A wire case pins `end_turn` as stop, a catalog case pins `minimum_tier` from a recorded row, and the picker shows the plan, checked with `pnpm snap`.

## Evidence

Filled at landing: what ran and where its output is.
