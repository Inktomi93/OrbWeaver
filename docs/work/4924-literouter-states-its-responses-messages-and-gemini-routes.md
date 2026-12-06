---
kind: work
status: open
updated: 2026-12-06
priority: P3
challenge: B
scores: 2,2,2,1,1
area: inference
plan: model-facts
---

# LiteRouter states its Responses, Messages and Gemini routes from the list

## What

Each live row's `endpoints` states `supported`, `converted` or `unknown` per route. Declare the Responses, Messages and Gemini-native routes on the row (`packages/contracts/src/inference/builtin-providers.ts:216` declares chat only) and serve a model on a route only where its `endpoints` says `supported`. Auto keeps preferring chat completions.

## Why

Live, `messages` is supported on most rows, `responses` on many and `generate_content` on some. Claude on the Messages route keeps thinking blocks and native caching and finishes with Anthropic stop reasons (`docs/law/literouter-api-surface.md`, <https://docs.literouter.com/endpoints>).

## Done when

The row declares the routes, a model serves a route only where its `endpoints` says `supported`, and a case on recorded rows shows a Claude id on Messages and a chat-only id on chat.

## Evidence

Filled at landing: what ran and where its output is.
