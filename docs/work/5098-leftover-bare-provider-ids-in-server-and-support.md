---
kind: work
status: doing
updated: 2026-12-08
priority: P3
challenge: C
scores: 1,0,0,1,1
area: tooling
lane: wt/agent-a541042c572e58b4d
plan: custom-endpoints
---

# Leftover bare provider ids in server and support tests become constants

## What

Test files under `tests/server`, `tests/support` and other test trees still spell `"custom-openai"` and other provider ids bare. Replace them with the constants in `packages/contracts/src/inference/provider-id.ts`, using a codemod.

## Why

A renamed provider id must fail `tsc` everywhere. `tests/inference` is already swept.

## Done when

An ast-grep sweep over the test trees finds no bare built-in provider id literal, and the suites pass.

## Evidence

Filled at landing: what ran and where its output is.
