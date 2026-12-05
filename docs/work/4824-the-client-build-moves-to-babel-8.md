---
kind: tooling
status: open
updated: 2026-12-05
priority: P3
challenge: B
scores: 2,1,2,1,1
area: client
---

# The client build moves to Babel 8

## What

`@orb/client` depends on `@babel/core` 7.29.7 for the React Compiler pass, while `@babel/parser` already sits on 8. Move `@babel/core` to 8 with `@rolldown/plugin-babel`, and confirm the compiler still runs on every module it ran on.

## Why

Owner ruled the major updates are boarded and land after the model-facts plan closes.

## Done when

The client builds on Babel 8 with the React Compiler on; the client component tests and the production build pass.

## Evidence

Filled at landing: what ran and where its output is.
