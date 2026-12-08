---
kind: tooling
status: doing
updated: 2026-12-08
priority: P2
challenge: A
scores: 2,2,1,2,2
area: tooling
lane: wt/agent-ab76795106342e98f
plan: typed-enforcers
---

# A lint rule refuses vendor and wire name comparisons in inference

## What

Add a native lint rule over `packages/inference/src` that refuses comparing a vendor or route identity member to a string literal. Covered members: `wire`, `api`, `dialect`, `providerId`, `nativeChat`, `modelInfoApi`, the catalog reader, and `features.*`, written `x.k === "..."`, `x.k !== "..."`, `x?.k` or `x["k"]`, plus a `switch` on those members.

The ruled homes are allowed: a total table keyed by the member's union, and a backend's own wire narrowing guard until 5033 lands. Enable the rule at zero once 5066, 5052, 5056 and the catalog reader tables have removed every site. Use no baseline.

Owner (deja:61275a0a-0c69-4e70-a7df-96caa953232b): "any fixes we need to make to make things less hand maintained and make the compiler work for us?"

## Why

The cleanup turned each hand dispatch into a total table, but nothing stops the next change from adding an `=== "agent-sdk"` or `nativeChat === "ollama"` check, which compiles and quietly breaks the next vendor.

## Done when

The rule runs in `pnpm lint:eslint` at zero sites over `packages/inference/src`, a planted `route.wire === "google-generative-ai"` and a planted `switch (row.api)` each fail it, and a total-table lookup passes.

## Evidence

Filled at landing: what ran and where its output is.
