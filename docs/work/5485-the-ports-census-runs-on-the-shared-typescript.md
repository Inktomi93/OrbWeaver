---
kind: tooling
status: doing
updated: 2026-12-14
priority: P2
challenge: A
scores: 2,2,2,1,2
area: tooling
lane: wt/agent-a5c59b312143b0ec1
plan: unwired-code
---

# The ports census runs on the shared TypeScript 7 build, and the unwired tool loads no TypeScript 6

## What

Move the ports census (`pnpm unwired ports`, `tooling/src/unwired/ports/`) off its own TypeScript 6 program onto the shared TypeScript 7 build, as a scan under `all` or a question read through `--from`, and retire the `ports` verb with no alias. Split the port flow helpers it shares with the port-ownership lint rules in `tooling/src/eslint/` into compiler-free logic: the lint rules feed them typescript-eslint facts and the census feeds them graph facts. Fold the census into the shapes scan's ports module where they compute the same fact, comparing case by case first. Amend ADR 0357's TypeScript 6 carve-out.

## Why

The census builds a second whole program on the old compiler, against the owner's one-build ruling, and computes port facts the graph's shapes scan also computes. Only the lint rules need TypeScript 6, because typescript-eslint speaks its API.

## Done when

No module under `tooling/src/unwired` imports `typescript`, the census output on the real tree matches its TypeScript 6 output row by row with every difference explained, the `ports` verb is gone, and the port-ownership lint suites pass.

## Evidence

Filled at landing: what ran and where its output is.
