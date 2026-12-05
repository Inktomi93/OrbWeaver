---
kind: tooling
status: open
updated: 2026-12-05
priority: P3
challenge: B
scores: 2,1,1,1,2
area: tooling
plan: model-facts
---

# A type forward outside a module door fails lint

## What

Knip keeps a dead `export type { X } from` alive whenever a used export of the same file names `X`, and no knip option changes that. Add an ESLint `no-restricted-syntax` selector for a type re-export with a source in a file that is not a door: a module's `index.ts`, a file directly under a grouping directory, or an inference root file. Source: `reports/lanes/2026-12-05-inference-gate-audit.md` item 6.

## Why

One home per type (`AGENTS.md`): each forward is a second door to a `contract/` type that no gate can see.

## Done when

The selector is on at zero for inference after the alias audit's forward deletions land; the other packages' sites are filed per package; a planted forward in a wire file fails `pnpm lint:eslint`.

## Evidence

Filled at landing: what ran and where its output is.
