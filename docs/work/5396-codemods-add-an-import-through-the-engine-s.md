---
kind: tooling
status: open
updated: 2026-12-13
priority: P3
challenge: C
scores: 2,1,1,0,1
area: tooling
plan: package-and-domain-layering
---

# Codemods add an import through the engine's ensureImport

## What

Fourteen codemods under `tooling/src/codemods/` each hand-roll the edit that adds `import { X } from Y` (for example `importEdits` in `tooling/src/codemods/prove-population/scripts/codemod.ts`), each with its own rules for merging into an existing statement, skipping a type-only statement and handling a name already in use. Replace each with `ensureImport` from `codemod/ast-edit`, which merges per module, refuses a type-only statement, takes a fresh name on collision and returns no edit when the import exists. A codemod that computes its own module path (the kit-relative path in `prove-population`, the lib barrel in `class-cluster-to-constant`) passes that path to `ensureImport`. Record in the codemod skill that new codemods use it.

## Why

Fourteen copies of one job drift apart, and each new codemod writes a fifteenth; the engine ships the job with collision and merge handling the copies only partly have.

## Done when

No codemod script builds an import statement by text, every touched codemod's fixtures pass unchanged under `pnpm test:tools tests/tooling/codemods/fixtures.suite.repo.int.test.ts`, and the codemod skill names `ensureImport` as the way a codemod adds an import.

## Evidence

Filled at landing: what ran and where its output is.
