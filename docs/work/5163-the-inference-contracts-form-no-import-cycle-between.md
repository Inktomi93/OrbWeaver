---
kind: work
status: open
updated: 2026-12-09
priority: P3
challenge: C
scores: 1,1,1,1,1
area: contracts
---

# The inference contracts form no import cycle between capability, features and the provider schema

## What

A dependency-cruiser module graph of `packages/contracts/src` shows one strongly connected set: `inference/capability`, `inference/features.ts`, `inference/provider-schema.ts`, `inference/providers.ts`, `inference/builtin-providers.ts` and `inference/route-key.ts`, with `inference/capability` and `inference/features.ts` importing each other. Find what each back edge carries and move it to the lower file, so the capability block and the feature vocabulary sit in one order.

## Why

The contract layer is the most-depended-on code in the repo, and a cycle there means no file in the set can be read or changed alone.

## Done when

The module graph of `packages/contracts/src/inference` holds no strongly connected set, and a `no-circular` rule scoped to it passes.

## Evidence

Filled at landing: what ran and where its output is.
