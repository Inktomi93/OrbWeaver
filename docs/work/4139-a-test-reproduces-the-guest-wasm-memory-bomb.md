---
kind: work
status: open
updated: 2026-12-01
priority: P3
challenge: C
scores: 1,1,0,1,2
area: plugins
plan: test-foundation
---

# A test reproduces the guest WASM memory bomb the plugin-host README measures

## What

The plugin-host README states a guest WASM allocation grows to the 48 MiB ceiling and ends in a contained out-of-memory, but no test reproduces it; the QuickJS bump note can only name the Worker heap bomb and heap-growth tests as the nearest proofs.

## Why

A QuickJS bump re-proves the sandbox memory ceiling only if a test drives a guest to it.

## Done when

A test in tests/server/infra/plugin-host drives a guest allocation to the wasmMemory ceiling through the production runtime, asserts a contained out-of-memory with the host alive, and the QuickJS bump note in pnpm-workspace.yaml names it.

## Evidence

Filled at landing: what ran and where its output is.
