---
kind: bug
status: doing
updated: 2026-12-01
priority: P1
challenge: A
scores: 2,2,2,2,2
area: inference
lane: server-facts
plan: inference-flow
---

# An Ollama row's detection probe hides the native facts side-gen asserts

## What

`4438` turned on `detectServer` for the ollama row (`packages/contracts/src/inference/builtin-providers.ts:242`), and two existing cases go red on main: `tests/inference/roles/side-gen.int.test.ts:739,761` (11, 12). The resolver's detection probe runs before the native read, and the scripted server never has `/api/version`, `/api/ps`, `/api/show` asked for it, so the resolved capability loses `settable` (`context: { window: 4096, windowDeclared: true }`, no `settable.max: 32768`) and `num_ctx` is never sent. The suite's subject is the num_ctx a native row sends, not detection (which has its own suite); either script the probe so the native facts still win for a server that is its own server, or pin detection off for these two rows in a way that keeps the native read — the first attempt at the latter dropped the native read too, so read `resolve/behave-as.ts` before choosing. Evidence: `pnpm test tests/inference/roles/side-gen.int.test.ts` → 27 passed, 2 failed.

## Why

A red suite on main blocks the push, and a capability that silently loses its settable window is the class of bug the detection work exists to prevent.

## Done when

Both cases pass with detection on: the scripted native server answers whatever the probe asks and the resolved capability still carries the native `settable` and window; `pnpm test tests/inference/roles/side-gen.int.test.ts` is green and no other inference suite regresses.

## Evidence

Filled at landing: what ran and where its output is.
