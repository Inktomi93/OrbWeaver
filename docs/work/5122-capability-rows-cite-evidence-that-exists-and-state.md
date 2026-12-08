---
kind: work
status: open
updated: 2026-12-08
priority: P3
challenge: D
scores: 1,0,0,1,0
area: inference
plan: model-facts
---

# Capability rows cite evidence that exists and state each fact once

## What

- `packages/inference/src/capability/sources/curated/anthropic.ts:291,336,430,462,483,504,591,706,740,856,888,924,972,988,1036,1053,1068,1086` `evidence.cite`: repoint each pointer to `chat-models.ts`, `turns.ts` constants, `SHAPING-MATRIX`, a bare section sign or `a probe script/` to its row in `docs/law/model-matrix-anthropic.md`, or drop the pointer.
- `packages/inference/src/capability/sources/curated/google.ts:122,149,159,169,212,627,635,783,791,850`, `curated/openai.ts:313,393,405,413,594,636,896`, `curated/deepseek.ts:76`, `curated/meta.ts:20`, `curated/mistral.ts:20`, `curated/xai.ts:20`, `curated/qwen.ts:39,51`, `curated/local-light.ts:71,90` `evidence.cite`: the same repoint for `resolve-model-capability.ts`, `a probe script/`, `rec-probe.mjs`, `(F15)` and `#317`.
- `packages/inference/src/capability/sources/measured/openrouter.ts:28,43,64,83,185` and `measured/local-servers.ts:13` `evidence.cite`: the same repoint for `a probe script/`, `rec-probe` and `wire-fixes-or-echo`.
- `packages/inference/src/capability/sources/curated/anthropic.ts:194,202,210,220,230,238,247,297,323,877,913,929,1073` `match.model` `"^(anthropic/)?claude[-/]"`: one named constant beside `SYSTEM_ROW_MODELS` and the other model regexes.
- `packages/inference/src/capability/sources/curated/openai.ts:389` `maxToolDefinitions: 128`: drop it; the broad row at `:319` states the limit for every chat model.
- `packages/inference/src/capability/record.ts:299-301,444-446,691-693` `frozenFact`, `rawOf`, `attemptsAt`: one function for the stated-or-estimated attempt projection.

## Why

A cite is shown in the connection explain view, and a cite to a file the tree does not hold sends the reader nowhere. A fact stated by two composing rows is overridden by the later one when only the first is edited. The attempt projection has diverged once already.

## Done when

Every `evidence.cite` path or section names a tracked file or a `docs/law/model-matrix-*.md` row. The Claude family regex is one constant. Each OpenAI tool limit is stated once. One projection function serves the three record readers.

## Evidence

Filled at landing: what ran and where its output is.
