---
kind: work
status: open
updated: 2026-12-05
priority: P3
challenge: C
scores: 2,0,1,1,1
area: inference
plan: model-facts
---

# Provider vocabulary and shared literals are declared several times inside the inference package

## What

The provider-option namespace keys, the openai-compatible body keys (`plan/turns.ts`, `openai-compat/body.ts`, `ollama-native.ts`), the witness verdict prefixes and type, and shared HTTP and data-URL literals are each spelled in several files. Give each one home (`contract/wire.ts` for keys and verdicts, `backends/http/` and `plan/media.ts` for literals, kit for a time constant) and import it everywhere. Sites: the alias audit report, kind 3.

## Why

A key spelled twice drifts, and the wire body is where a drift silently stops a field reaching the vendor.

## Done when

Each lives once, every former copy imports it, and an ast-grep scan for the literal values over `packages/inference/src` finds only the homes.

## Evidence

Filled at landing: what ran and where its output is.
