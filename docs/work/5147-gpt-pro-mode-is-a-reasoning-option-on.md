---
kind: work
status: open
updated: 2026-12-11
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
plan: model-facts
---

# GPT pro mode is a reasoning option on the Responses route

## What

Offer `reasoning.mode: "pro"` on the direct Responses route for the GPT models that accept it, as a stated capability fact. Evidence: `reports/inference-reasoning-audit/2026-12-08-verified.md`, C9.5.

## Why

The probe accepted it, and today pro is reachable only through OpenRouter's separate `-pro` ids.

## Done when

A planner case sends pro mode where the row states it and refuses it by name elsewhere.

## Evidence

Commit 1643ec22a6. OpenAI's reasoning guide documents `reasoning.mode: "standard" | "pro"` on the Responses API for GPT-5.6 and GPT-6 (Chat Completions has only `reasoning_effort`). The curated OpenAI rows state `reasoning.executionModes: ["standard", "pro"]` for those ids on `api: "responses"`, excluding `-pro` ids; `resolveChat` sends `reasoningMode` where the leaf states it and raises `reasoning_mode_dropped` where it does not; the runner writes `reasoning.mode` into the Responses body's `reasoning` object beside the effort, because the SDK gates that write on a model catalog that is stale for these ids. The preset carries the option as a control with a Reasoning-cluster select.

Ran: biome check, `pnpm lint:eslint`, `pnpm typecheck tsconfig.node.json packages/client/tsconfig.json tsconfig.tests-dom.json` and `pnpm knip`, all clean; `pnpm test tests/inference` 3034 passed, plus the touched contracts, client warning and hidden-values suites.

Red proofs: a planted send-regardless break reds `tests/inference/resolve/chat-knob-folds.test.ts:55` and `tests/inference/backends/openai-compat/responses-turn.int.test.ts:564`; a planted mode-removal break reds `responses-turn.int.test.ts:560`. Each was restored and re-run green.
