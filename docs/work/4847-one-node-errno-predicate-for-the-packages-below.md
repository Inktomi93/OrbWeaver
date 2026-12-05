---
kind: work
status: open
updated: 2026-12-05
priority: P3
challenge: C
scores: 1,1,0,1,1
area: kit
---

# One Node errno predicate for the packages below server

## What

`isMissingFile` is written in `packages/server/src/primitives/errno/index.ts`, `packages/plugin-toolchain/src/index.ts` with an inline copy in its `support.ts`, and `packages/default-content/src/index.ts`. Kit is isomorphic and cannot hold it with Node types. Decide its home: a kit guard that reads `code` with no Node types, or a recorded ruling that each package keeps its own. Source: `reports/lanes/2026-12-05-lint-and-gate-scope.md`.

## Why

One home per concept (`AGENTS.md`).

## Done when

One predicate, every missing-file catch reads it, or the ruling names why each package keeps a copy.

## Evidence

Filled at landing: what ran and where its output is.
