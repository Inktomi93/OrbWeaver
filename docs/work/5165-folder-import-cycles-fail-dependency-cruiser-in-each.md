---
kind: tooling
status: doing
updated: 2026-12-14
priority: P3
challenge: D
scores: 1,0,0,1,0
area: tooling
lane: wt/agent-a0a92e1632dc819a9
plan: package-and-domain-layering
---

# Folder import cycles fail dependency-cruiser in each area that reaches zero

## What

`.dependency-cruiser.ts` already refuses file cycles (`no-circular`, inherited through `recommended-strict`). Folder cycles are unguarded: a `scope: "folder"` rule with `to: { circular: true }` reports them across contracts, client features, server domain chat, db, server entry, automation and contracts inference. Add one folder-scope circular rule per area, generated from a `CYCLE_AREAS` shared-facts table, as each area's item lands. Measured at zero now (deja:97933d8c-900f-4f62-977c-25fff656bf66): kit, inference, ui, workbench, plugin-toolchain, default-content and each server layer. Not at zero: client tiers (5172), client features (5168), contracts (5170), db (5171), server domain (5166, 5174); tooling and testkit are 5499. Evidence: `reports/code-reviewer/2026-12-09-dependency-layering-audit.md`, B1, and the cake lane's `cbcake-dependency-cake.md`.

## Why

Every tangle the layering audit found has no file cycle, so the file-level rule never sees it.

## Done when

A folder-scope circular rule read from `CYCLE_AREAS` covers every package area at zero, and `pnpm depcruise` refuses a planted folder cycle in one of them.

## Evidence

Filled at landing: what ran and where its output is.
