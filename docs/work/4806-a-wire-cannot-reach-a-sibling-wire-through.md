---
kind: tooling
status: open
updated: 2026-12-05
priority: P3
challenge: C
scores: 1,0,1,1,1
area: tooling
plan: model-facts
---

# A wire cannot reach a sibling wire through a loose backends file

## What

`infra-strategy-isolation` matches `backends/<wire>/` on both sides, so a wire file that imports a loose `packages/inference/src/backends/*.ts` file can reach a sibling wire through it. Add a rule refusing a wire directory's import of a loose backends file. Source: `reports/lanes/2026-12-05-inference-gate-audit.md` item 2.

## Why

`docs/law/Tier-3b-Providers.md` §11 invariant 2 says no backend imports another; the loose files sit above the wires.

## Done when

The rule is on at zero sites; both plant shapes in the audit report fail `pnpm depcruise`; the agent-sdk firewall case still holds.

## Evidence

Filled at landing: what ran and where its output is.
