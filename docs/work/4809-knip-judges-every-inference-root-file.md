---
kind: tooling
status: open
updated: 2026-12-05
priority: P3
challenge: D
scores: 1,0,0,1,0
area: tooling
plan: model-facts
---

# Knip judges every inference root file

## What

The inference workspace inherits knip's default entry glob, which treats `src/cli.ts` and `src/main.ts` as entries, so a new root file of either name passes both knip modes. Set `entry: []` on `packages/inference` in `knip.ts`; the exports map still supplies `src/index.ts`. Check `packages/kit`, `packages/contracts` and `packages/db`, which also set no entry. Source: `reports/lanes/2026-12-05-inference-gate-audit.md` item 5.

## Why

ADR 0015 allows only the door files at the inference package root.

## Done when

`entry: []` lands; `pnpm knip` and `pnpm knip:prod` pass on the clean tree; a planted `src/cli.ts` and `src/main.ts` are reported as unused files in both modes; the three other packages are measured and fixed or ruled.

## Evidence

Filled at landing: what ran and where its output is.
