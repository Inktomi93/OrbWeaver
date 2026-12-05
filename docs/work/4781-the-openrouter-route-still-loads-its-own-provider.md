---
kind: work
status: open
updated: 2026-12-05
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
plan: model-facts
---

# The OpenRouter route still loads its own provider SDK only to attach two headers

## What

Decision 17 of `docs/plans/model-facts/design.md` drops `@openrouter/ai-sdk-provider` once parity holds: OpenRouter rides the `openai-compat` wire with `dialect: "openrouter"`, the body shaping is ours, and `createOpenRouter` only adds the referer and title headers, a fetch wrapper and a base URL. The adopted package still declares it in `packages/inference/package.json`. Pin the parity case (the two headers, the fetch wrapper, any OR-only routing field) against the compatible factory, then remove the package and its manifest line in the same commit.

## Why

A second provider SDK for one route is a dependency whose only job our own factory already does, and the plan rules it out once parity holds.

## Done when

A case shows an OpenRouter turn sends the referer and title headers and the OR routing fields through the compatible factory, `@openrouter/ai-sdk-provider` appears in no manifest or import, and `pnpm knip` passes.

## Evidence

Filled at landing: what ran and where its output is.
