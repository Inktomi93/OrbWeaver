---
kind: decision
status: open
updated: 2026-12-04
priority: P2
challenge: S
scores: 2,2,3,3,2
area: inference
plan: model-facts
---

# The chat route is chosen per request from the routes a connection offers, never by the user

## What

`resolve/coherence.ts:9-29` picks one chat api per model kind, and a connection's `auto` means the provider's first api, not what the request needs. Capability cells are already api-scoped (`match {provider, wire, api, model}`) and the Responses path exists, but a tool-needing task on a provider whose first api is chat-completions never reaches an api where the model can call tools. Its original premise was wrong: it claimed the 6.2 row states tools on a Responses api, where `builtin-providers.ts:70` declares only `chat-completions` and `curated/openai.ts:305-310` strikes tools on that api. 4672 adds the route; this item chooses among routes that exist.

## Why

Every provider that serves more than one protocol makes this a per-request question, and no per-model branch can answer it without growing a row per model. The decision also fixes the refusal story: right now a model that can only call tools on one api reads as if it cannot call tools at all.

## Done when

`auto` selects a route per request by running **compose per route entry** and taking the first route, in provider order, that yields a plan — the same search as axis choice one level up, not a second decision procedure — with a pinned `api` as an override and a pin that cannot satisfy the task refusing by name with Auto offered. The verdict vocabulary is the one that already exists (`CapabilityRequirement`, `requirementMet`, `RequirementVerdict`, consumed by `resolve-task.ts`, `connection-roles.ts` and the connection editor); this item adds route enumeration and order, not a second way to say why a row cannot serve a task. A task requirement is a declarative need and a planner's candidates are about the request being built; the selector uses both without merging them. A model that states tools on chat with a reasoning constraint sends chat and applies it, a model with tools on neither route refuses by name, and once 4672 has added a tool-capable Responses route a task that needs tools sends there with no user choice. No selector names a model or vendor.

## Evidence

Filled at landing: what ran and where its output is.
