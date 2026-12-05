---
kind: tooling
status: open
updated: 2026-12-05
priority: P3
challenge: A
scores: 2,2,2,2,2
area: plugins
---

# The plugin toolchain moves to TypeScript 7

## What

`@orb/plugin-toolchain` depends on `typescript` 6.0.3 as its runtime compiler, and TypeScript 7.0 has shipped as a stable release. The toolchain builds and checks every plugin, the buddy's `check` command included, so the compiler host, the overlay file source and the plugin author templates move together.

## Why

Owner ruled the major updates are boarded and land after the model-facts plan closes; the toolchain compiler is the one that reaches plugin authors.

## Done when

The toolchain runs on TypeScript 7; the plugin toolchain suites, the showcase plugin builds and the buddy check command pass; the plugin-authoring release notes name the compiler change.

## Evidence

Filled at landing: what ran and where its output is.
