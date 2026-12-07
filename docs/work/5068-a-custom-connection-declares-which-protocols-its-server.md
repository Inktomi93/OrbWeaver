---
kind: work
status: doing
updated: 2026-12-07
priority: P2
challenge: A
scores: 2,2,2,2,2
area: inference
lane: wt/agent-acab846f7ec7f3f3f
plan: custom-endpoints
---

# A Custom connection declares which protocols its server answers

## What

Add a protocol checklist to Custom connections.

- Tick chat completions (on by default), Responses and Anthropic Messages, each with an optional path.
- Each tick becomes a route of the existing route shape on its wire.
- A server-type picker (the curated local server rows plus "OpenAI-compatible API, the basics") pre-fills routes, sampler facts and spellings; detection only pre-selects it.
- A ticked Messages route lists models through its own reader.
- `requireDeclaredRoutes` admits the connection's own declared routes.

Owner (deja:61275a0a-0c69-4e70-a7df-96caa953232b): "vllm supports openai compatible and responses and anthropic messages".

## Why

A Custom connection is fixed to one chat completions route, so a server that also answers Responses or Messages cannot be used through them, and a custom Anthropic-protocol row reads no model list.

## Done when

A Custom connection that ticks Responses and Messages resolves three routes the planner picks between per task, its Messages route lists models, and the server refuses a route outside the three protocols.

## Evidence

Filled at landing: what ran and where its output is.
