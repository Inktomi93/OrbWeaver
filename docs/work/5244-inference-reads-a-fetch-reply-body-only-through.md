---
kind: tooling
status: open
updated: 2026-12-11
priority: P2
challenge: B
scores: 2,1,1,1,1
area: tooling
plan: model-facts
---

# Inference reads a fetch reply body only through the capped reader

## What

Owner: "do any of the findings have a common thing we could make a lint rule or dep rule or custom eslint to fix" (deja:bf25abe9-2547-406e-bdac-86038ecedfb0). Add a native ESLint rule that refuses `.text()`, `.json()`, `.arrayBuffer()` and `.blob()` on a fetch `Response` in `packages/inference/src/**` outside `packages/inference/src/backends/http/capped-body.ts`, and move every existing site onto the capped reader.

## Why

Unbounded reply reads recurred in every inference sweep: fetch-json, language-model fetch, ollama-native, catalog detect and `openai-compat/images.ts`, each found by review after the fact.

## Done when

- [ ] The rule is on at zero in `eslint.config.ts`, with no baseline and no suppression.
- [ ] A rule test shows a raw body read refused and the capped reader admitted.
- [ ] Every former site reads through the capped reader, with its affected suites green.

## Evidence

Filled at landing: what ran and where its output is.
