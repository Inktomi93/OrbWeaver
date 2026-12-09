---
kind: tooling
status: open
updated: 2026-12-09
priority: P3
challenge: D
scores: 1,0,0,1,0
area: tooling
plan: package-and-domain-layering
---

# Folder import cycles fail dependency-cruiser in each area that reaches zero

## What

`.dependency-cruiser.ts` already refuses file cycles (`no-circular`, inherited through `recommended-strict`). Folder cycles are unguarded: a `scope: "folder"` rule with `to: { circular: true }` reports them across contracts, client features, server domain chat, db, server entry, automation and contracts inference. Add one folder-scope circular rule per area, scoped by `from.path`, as each area's item lands, starting with the areas at zero today: `packages/server/src` outside `entry` and `domain`, `packages/inference/src`, `packages/ui/src` and `packages/kit/src`. Evidence: `reports/code-reviewer/2026-12-09-dependency-layering-audit.md`, B1.

## Why

Every tangle the layering audit found has no file cycle, so the file-level rule never sees it.

## Done when

A folder-scope circular rule covers every package area at zero, and `pnpm depcruise` refuses a planted folder cycle in one of them.

## Evidence

Filled at landing: what ran and where its output is.
