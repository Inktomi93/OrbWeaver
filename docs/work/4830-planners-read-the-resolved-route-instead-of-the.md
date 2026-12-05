---
kind: work
status: open
updated: 2026-12-05
priority: P2
challenge: A
scores: 2,1,2,2,2
area: inference
plan: model-facts
---

# Planners read the resolved route instead of the wire or a model name

## What

Owner asked "what other shapes are wrong" after the sampler carriage defect (deja:46c4a72e-b143-4127-90fd-269d7193fc55). Planners under `packages/inference/src/plan/` still answer per-route questions from the wire, the api or a model name: `prefixFormat` in `packages/inference/src/plan/cache.ts` falls back on the anthropic wire and sniffs `detectModelFamily` on OpenRouter; `packages/inference/src/plan/compose.ts` falls back to a literal hosted-common structured mode instead of `WIRE_STRUCTURED_MODE_DEFAULT`, and its anthropic prefill and forced-choice conflict rows hold for any server on that wire; `responsesSpelling` in `packages/inference/src/plan/reasoning.ts` drops every thinking budget and never spells a resolved display on chat-completions or responses; the responses branch of `packages/inference/src/plan/turns.ts` never continues a closing assistant row; `toolExamples` in `packages/inference/src/plan/target.ts` and the parallel-tools row in `packages/inference/src/plan/tools.ts` assume Anthropic for any messages server; the anthropic effort vocabulary and the derived budget floor apply to every model. Each answer reads a route-entry feature or a capability fact, with the wire default only where the route states nothing. Source: the plan-folder shape audit in this session.

## Why

Decision 4 gives each route entry its own api features, so one server can serve several apis differently; a planner that keys on the wire or a model name gives one answer for every server and breaks the rule that capability quirks live in curated rows.

## Done when

No planner branches on a model name; each listed site reads a route feature or capability fact, with a case where a non-Anthropic server on the messages wire and a vLLM responses route get their own answer; the structured-mode fallback reads the wire default table; a resolved display the route cannot carry raises a drop warning. The compiler enforces it: every api feature a planner reads is required in the resolved route features after the fold (declared, measured, advertised, curated, then the wire default), while a user-authored row may state none of them, so a fold source that stops covering a field fails `tsc` and a bare custom connection still resolves, with a case for a custom openai-compat row that states only a base URL; an ESLint rule refuses `Record` over `ChatApi`, `detectModelFamily` and provider-id or dialect comparisons under `packages/inference/src/plan/`, each red on a planted site.

## Evidence

Filled at landing: what ran and where its output is.
