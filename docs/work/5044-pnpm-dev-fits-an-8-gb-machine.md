---
kind: tooling
status: open
updated: 2026-12-07
priority: P2
challenge: B
scores: 2,2,1,1,1
area: tooling
---

# pnpm dev fits an 8 GB machine

## What

Bring a cold `pnpm dev` under 8 GB: start the dev native typecheck and the ESLint checker inside Vite only after the first client graph settles, and cut the steady memory the split measurement names, so the checkers still show errors live.

## Why

A cold `pnpm dev` peaks near 9 to 10 GB (Vite about 5 GB with its typed-lint checker, the native typecheck about 4 GB beside it), so a contributor on a base 8 GB machine swaps; the small-hardware ruling covers dev tooling.

## Done when

A cold `pnpm dev` on a sampled run peaks under 8 GB with both checkers on, and the contributor proof passes on an Apple Silicon runner.

## Evidence

Filled at landing: what ran and where its output is.
