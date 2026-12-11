---
kind: work
status: open
updated: 2026-12-11
priority: P3
challenge: C
scores: 1,0,0,1,1
area: tooling
plan: package-and-domain-layering
---

# Small floor fixes: ui art, foundation observability, infra network, a misnamed rule

## What

Add a rule that ui `art/` sits below primitives and add `art/` to `ui-lib-tokens-floor`; move `foundation/observability/debug/wire-capture.ts` beside `rings.ts`; move `infra/network/plugin-git.ts` into `infra/plugin-source/`; rename `infra-strategy-isolation` to an `inference-backends-` name. Evidence: `reports/code-reviewer/2026-12-09-dependency-layering-audit.md`, B10.

## Why

Each is an unclassified folder or a misplaced file that makes a stable folder depend on a less stable one, or closes a folder cycle.

## Done when

Each move lands, the rules pass, and the folder-scope rule (5165) covers ui and foundation at zero.

## Evidence

Filled at landing: what ran and where its output is.
