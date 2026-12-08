---
kind: bug
status: open
updated: 2026-12-08
priority: P3
challenge: C
scores: 0,1,0,1,1
area: inference
plan: model-facts
---

# Agent-sdk seed frames name the model each assistant row came from

## What

- `packages/inference/src/contract/agent-sdk-backend.ts:177-179` `SeedTurn.model` has no production writer: `seedTurnsFor` (`packages/inference/src/backends/agent-sdk/turn-input.ts:242`) and `toSeedTurns` (`packages/inference/src/backends/agent-sdk/session/frames.ts:40-44`) carry no model, so `frames.ts:137` always writes `SEED_FALLBACK_MODEL`. Wire the assistant row's model into the seed turn, red-first, or delete the field and the fallback with recorded evidence that the frame's model is never read.

## Why

A field that no producer writes is a promise the seed does not keep. Every seeded assistant frame claims the same placeholder model.

## Done when

Either a test shows a seeded assistant frame naming the model its history row records, or the field and `SEED_FALLBACK_MODEL` are gone and the deletion names its evidence.

## Evidence

Filled at landing: what ran and where its output is.
