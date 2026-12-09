---
kind: work
status: open
updated: 2026-12-09
priority: P3
challenge: C
scores: 1,1,1,1,1
area: contracts
blocked: on 5183
plan: package-and-domain-layering
---

# The inference contracts form no import cycle between capability, features and the provider schema

## What

A dependency-cruiser module graph of `packages/contracts/src` shows one strongly connected set: `inference/capability`, `inference/features.ts`, `inference/provider-schema.ts`, `inference/providers.ts`, `inference/builtin-providers.ts` and `inference/route-key.ts`, with `inference/capability` and `inference/features.ts` importing each other. Find what each back edge carries and move it to the lower file, so the capability block and the feature vocabulary sit in one order.

## Why

The files import each other across folders in both directions (no file-level cycle; the folders tangle), so the most-depended-on contract code has no clear order between the capability block and the feature vocabulary.

## Done when

The `packages/contracts/src/inference` folder graph holds no folder cycle, and a folder-scope circular rule (5165) scoped to it passes.

## Evidence

Filled at landing: what ran and where its output is.
