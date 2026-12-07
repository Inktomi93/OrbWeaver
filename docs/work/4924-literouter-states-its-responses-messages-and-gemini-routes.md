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

Declare LiteRouter's Messages, Responses and Gemini routes on its row, each with the base path and auth probed live, and stop any model from taking a route LiteRouter does not serve it on. Design, from the routers lane's survey:

- A new capability fact says a route does not serve this model, and `requirementMet` fails on it. The per-model route fold in `resolveTaskFold` (`packages/inference/src/resolve/resolve-task.ts`) already drops a route that fails `carries`, before `route/select.ts` sees it.
- The LiteRouter catalog keeps each route's `endpoints[].status`, and the advertised tier states the fact per route.
- When the list was not read, a list-gated route counts as unserved unless the list said `supported`, so a cold catalog never sends a 404 turn.

## Why

Live, `messages` is supported on most rows, `responses` on many and `generate_content` on some. Claude on the Messages route keeps thinking blocks and native caching and finishes with Anthropic stop reasons (`docs/law/literouter-api-surface.md`, <https://docs.literouter.com/endpoints>).

## Done when

A model the list does not serve on a route never takes that route, and an unread list never offers it. A Claude id goes out on Messages and a chat-only id stays on chat. Each case is pinned through the production funnel, and the three routes are confirmed by a live probe.

## Evidence

Filled at landing: what ran and where its output is.
