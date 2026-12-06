---
kind: work
status: open
updated: 2026-12-06
priority: P3
challenge: B
scores: 2,1,1,1,1
area: inference
plan: model-facts
---

# OpenRouter leftovers: measured-tier premises, price parts and the router metadata header

## What

(a) Fix the header of `packages/inference/src/capability/sources/measured/openrouter.ts:5-10`, which says the list advertises `temperature` for `claude-opus-5` and `claude-opus-4.8`, and extend the adaptive-mode pattern at `:58` to `claude-mythos-5`, `-5.1`, `-5.2` and `claude-haiku-5.5`. (b) Read the price parts the catalog still skips: `web_search`, `image`, `image_token`, `image_output`, `audio`, `audio_output`, `input_audio_cache`, `discount` and the time-window overrides `utc_start`, `utc_end`, `utc_days` (`packages/inference/src/catalog/openrouter.ts:41-67,190-205,225-250`). (c) Send `X-OpenRouter-Metadata: enabled` where the served upstream matters and read `openrouter_metadata`; nothing in `packages/` sends it today.

## Why

(a) Live, neither Claude row lists any sampler, and the mythos and Haiku 5.5 ids list effort sets, so the premise text is false and the regex misses them. (b) `web_search` is priced on many rows and some rows carry time windows; a non-zero `discount` would overstate every cost, and image and audio input are billed parts the cost record cannot state. (c) The header returns `openrouter_metadata` with `strategy`, `region` and `summary`; the served-upstream label comes from the SDK bag today (`docs/law/openrouter-api-surface.md`, <https://openrouter.ai/docs/guides/routing/routers/router-metadata>).

## Done when

Each lettered point is fixed or closed with a cited reason: the header cites a current probe, each new id has a measurement or stays advertised by record, and a fixture row with each price part prices as the docs define.

## Evidence

Filled at landing: what ran and where its output is.
