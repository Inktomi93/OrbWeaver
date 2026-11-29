---
kind: tooling
status: doing
updated: 2026-11-29
priority: P3
challenge: B
area: plugins
lane: claude-b
plan: unwired-code
---

# CI proves the vendored QuickJS build matches its recipe

## What

The vendored quickjs-emscripten build is produced locally by scripts/build-quickjs-wasm.sh from pinned sources, but nothing checks that the committed binary is what the script produces.

## Why

A vendored binary nobody can reproduce is a supply-chain blind spot in the plugin sandbox.

## Done when

A CI job (or a documented manual check if CI cannot run emsdk) rebuilds from the pinned image and sources and compares the wasm hash to the vendored one, failing on a mismatch.

## Evidence

Filled at landing: what ran and where its output is.
