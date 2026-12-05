---
kind: tooling
status: open
updated: 2026-12-05
priority: P3
challenge: C
scores: 1,1,1,1,1
area: tooling
---

# The tooling majors move: puppeteer-core, vite-plugin-checker, cross-spawn and the workers types

## What

`puppeteer-core` 25 to 26, `vite-plugin-checker` 0.14 to 1.1, `cross-spawn` 7 to 8, and `@cloudflare/workers-types` 4 to 5 (kept only for the drizzle-kit type patch) each have a new major. Move each with its callers.

## Why

Owner ruled the major updates are boarded and land after the model-facts plan closes.

## Done when

Each package is on its new major; the lighthouse and snap tooling, the client dev checker, the tooling process helpers and the drizzle-kit patch work; the affected tooling tests pass.

## Evidence

Filled at landing: what ran and where its output is.
