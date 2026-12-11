---
kind: tooling
status: open
updated: 2026-12-11
priority: P2
challenge: C
scores: 1,1,1,1,1
area: tooling
plan: model-facts
---

# A table declared frozen fails pre-push when its content changes

## What

From the pattern mining in `reports/code-reviewer/2026-12-11-inference-pattern-mining.md` (deja:bf25abe9-2547-406e-bdac-86038ecedfb0). Add a repository integrity test that hashes each table whose header declares it frozen, starting with `NARROWING_BUILD_FEATURES` in `packages/server/src/primitives/embedding-generation/legacy-features.ts`, and fails when the content moves.

## Why

The sweep train edited that frozen table, which would have made every stored embedding library demand a re-index; only a combined test run caught it.

## Done when

- [ ] Editing a frozen table fails the test with a message naming the table and why it is frozen, shown red with a planted edit.
- [ ] Only header-declared frozen tables are hashed.

## Evidence

Filled at landing: what ran and where its output is.
