---
kind: decision
status: open
updated: 2026-12-03
priority: P2
challenge: S
scores: 2,2,3,3,2
area: inference
plan: model-facts
---

# The chat route is chosen per request from the routes a connection offers, never by the user

## What

`resolve/coherence.ts:9-29` picks one chat api per model kind, and a connection's `auto` means *the provider's first api*, not what the request needs. Capability cells are already api-scoped (`match {provider, wire, api, model}`) — the 6.2 row states tools only on the Responses api — and the Responses runner exists, but a tool-needing task on a provider whose first api is chat-completions never reaches the route where the model can call tools.

A user cannot be asked to pick Responses sometimes and Chat Completions other times; that is a protocol choice leaking into the product.

## Why

Every provider that serves more than one protocol makes this a per-request question, and no per-model branch can answer it without growing a row per model. The decision also fixes the refusal story: right now a model that can only call tools on one api reads as if it cannot call tools at all.

## Done when

`auto` selects a route per request from the routes the connection offers, using the task's hard needs and each route's folded api-scoped capability, preferring the provider row's declared order at equal fit and recording the chosen route on the resolved connection; a pinned `api` stays an override and a pin that cannot satisfy the task refuses by name with Auto offered. A tool task on a model that states tools only on Responses sends there with no user choice, a model that states tools on chat with a reasoning constraint sends chat and applies it, and a model with tools on neither route refuses by name. No selector names a model or vendor.

## Evidence

Filled at landing: what ran and where its output is.
