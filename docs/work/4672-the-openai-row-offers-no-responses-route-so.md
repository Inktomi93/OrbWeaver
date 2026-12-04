---
kind: work
status: open
updated: 2026-12-04
priority: P2
challenge: A
scores: 2,1,2,2,2
area: inference
plan: model-facts
---

# The OpenAI row offers no Responses route, so no cell can say where tools live on a 6.2 model

## What

`packages/contracts/src/inference/builtin-providers.ts:70` declares only `chat-completions` for OpenAI, and the curated 6.2 cell strikes tools on that api with a cite saying tool calling requires Responses (`packages/inference/src/capability/sources/curated/openai.ts:305-310`). No curated cell states tools on a Responses api and no row offers the api, so a tool task on a 6.2 model has no route that can carry it: the capability reads as no tools anywhere, not as tools elsewhere.

## Why

The selector (4641) is specified to send a tool task to the route that states tools, and on this provider there is no such route to send to. The vendor rule is already written down as a curated strike; the route that would carry it is missing, which makes the strike the whole truth instead of half of it. The case that proves it is the buddy: `buddy` declares `tools: true` in `TASK_DEFS` (`packages/contracts/src/inference/tasks.ts:91`), so a buddy bound to a 6.2 model is unserviceable today and reads as 'this model cannot call tools' rather than 'this route cannot'. No user should have to know which protocol carries the tools.

## Done when

The OpenAI provider row declares a `responses` api beside `chat-completions`, curated cells state 6.2's tools on that api and keep the chat strike, the Responses path already inside `openai-compat` serves it through one connection and one key, and a case resolves a 6.2 tool task on the Responses route with a cite.

## Evidence

Filled at landing: what ran and where its output is.
