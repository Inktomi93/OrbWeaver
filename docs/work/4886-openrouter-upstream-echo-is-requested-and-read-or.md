---
kind: work
status: open
updated: 2026-12-06
priority: P3
challenge: C
scores: 1,1,0,1,1
area: inference
plan: model-facts
---

# OpenRouter upstream echo is requested and read, or its spellings are removed

## What

From the server-domains lane (deja:46c4a72e-b143-4127-90fd-269d7193fc55): `ECHO_SPELLINGS` in `packages/contracts/src/inference/features.ts` has no reader, because nothing sends OpenRouter's upstream-echo request, so `pnpm knip:prod` flags it.

## Why

A feature spelling nothing sends is a promise with no witness.

## Done when

The OpenRouter route sends the echo request and a reader stores what comes back, with a case, or the spelling and its feature member are removed with the reason recorded; `pnpm knip:prod` is clean for it.

## Evidence

Filled at landing: what ran and where its output is.
