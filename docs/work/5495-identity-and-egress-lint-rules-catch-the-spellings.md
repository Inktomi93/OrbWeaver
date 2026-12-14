---
kind: tooling
status: doing
updated: 2026-12-14
priority: P2
challenge: B
scores: 2,2,2,1,1
area: security
lane: wt/agent-a6a6081396c2b3254
---

# Identity and egress lint rules catch the spellings they now miss

## What

From the ESLint audit (deja:97933d8c-900f-4f62-977c-25fff656bf66; `reports/scout/2026-12-14-eslint-a.md`, `eslint-b.md`). Close these holes, each with a red case first:

- `orb/room-token-mint`: its header admits a generic helper that casts to its own type parameter forges a token past every rule.
- `orb/principal-*`: every rule keys on the literal name `Principal` and on explicit return annotations, so an inferred return, `ReturnType`, or a type-level alias passes (`tooling/src/eslint/principal.ts`).
- `orb/no-raw-egress` and `orb/no-raw-http-client` name three client packages and the `http`, `https` and `http2` doors; `net`, `tls`, axios, got, `XMLHttpRequest` and `WebSocket` pass (`tooling/src/eslint/ambient.ts`).
- `orb/no-route-identity-branch` counts a switch total only when its default feeds a `never` parameter, and a missing `scope` option silently becomes `planner` (`tooling/src/eslint/route-identity.ts`).
- `orb/no-role-comparison` misses `Object.values(...).some(...)` and similar walks; `orb/sole-item-read` sees only a literal `0` index.
- canon-text-write lists four residuals in its own header: a namespace import handed whole, computed `schema[k]`, a helper named `delete`, a table name built from pieces (`tooling/src/eslint/security-policy.ts`).
- `VECTOR_TABLES` and `STATS_ROLLUP_TABLES` restate drizzle table names by hand; read them from the schema.

## Why

These rules guard the trust boundaries: who a caller is, which room a write may touch, and what the host may dial. A spelling that passes a guard is a forged token or an unpinned dial with no check that goes red.

## Done when

Each listed spelling has a refused case in its rule's suite that was red before the fix, the egress rules refuse every Node and npm network client door, a missing `scope` option is a config error, and the table lists come from the drizzle schema.

## Evidence

Filled at landing: what ran and where its output is.
