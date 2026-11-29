---
kind: bug
status: doing
updated: 2026-11-29
priority: P2
challenge: B
area: plugins
lane: claude-b
plan: unwired-code
---

# The guest memory limit counts large allocations under Emscripten

## What

Under Emscripten the quickjs-ng guest memory limit does not count blocks over 512 bytes, so a guest's large allocations pass the 32 MiB limit and only the 48 MiB wasmMemory wall stops them; an open upstream quickjs-emscripten pull request carries a two-line accounting fix.

## Why

Plugin guests are attacker code; the per-guest limit is the boundary the README promises, and the wall is a backstop, not the limit.

## Done when

The vendored build carries the accounting fix as one more patch in scripts/build-quickjs-wasm.sh, a guest allocating large blocks stops at the guest limit, the pin suites pass, and the plugin-host README states the measured ceiling.

## Evidence

Filled at landing: what ran and where its output is.
