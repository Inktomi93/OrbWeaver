---
kind: work
status: open
updated: 2026-12-11
priority: P2
challenge: C
scores: 1,1,1,1,1
area: server
plan: package-and-domain-layering
---

# Server domains reach infra only through injected handles

## What

Inject the `#infra/storage` steps `domain/import/workload-contributions.ts` imports; move the pure network predicates and egress error guards used by assets, connection, databank, plugin and share into `server/src/primitives`, import `SealedOpenError` type-only, and add a rule that a domain imports infra types only. Evidence: `reports/code-reviewer/2026-12-09-dependency-layering-audit.md`, B3.

## Why

Tier-3-Infra's sealed-executor invariant has domains consume infra through handles injected at `entry/`; runtime imports bypass it and one does file I/O.

## Done when

No runtime import from `server/src/domain` into `server/src/infra`, and the rule refuses a planted one.

## Evidence

Filled at landing: what ran and where its output is.
