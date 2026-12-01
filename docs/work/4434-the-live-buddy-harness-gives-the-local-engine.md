---
kind: tooling
status: open
updated: 2026-12-01
priority: P2
challenge: B
scores: 1,0,1,3,1
area: tests
plan: buddy
---

# The live buddy harness gives the local engine its context window

## What

The e2e harness authors the local engine as a vllm row that declares tool calls and no context window, so the familiar inherits the resolver's 8192-token guess and compacts after each skill read. A live drive of a dice-game request ended `step-limit` with no proposal; the same model with a declared 32768 window built the plugin in fifteen steps. Declare the engine's window in `TOOLS_DECLARED_CAPABILITY` (`tests/e2e/support/trpc.ts`), with the reason, so every live buddy build tests a real context.

## Why

A harness that feeds the familiar an 8192 window fails a capable model for the wrong reason and hides the product's real behavior.

## Done when

The live buddy suite runs on the declared window and a local build reaches a proposal; the constant carries the reason.

## Evidence

Filled at landing: what ran and where its output is.
