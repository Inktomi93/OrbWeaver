---
kind: bug
status: open
updated: 2026-12-13
priority: P2
challenge: C
scores: 1,1,1,1,0
area: tooling
plan: package-and-domain-layering
---

# rename-identifier leaves an aliased value import on the old name

## What

With `import { foo as f } from "./decl.ts"`, `rename-identifier` renames the declaration `foo` to `bar` but leaves the import specifier spelling `foo`, so the import no longer resolves. `references()` of the declaration does not include the specifier's imported name when it is aliased. Rename the imported name of every aliased specifier whose module resolves to the declaring file, and add a fixture case with a value alias.

## Why

A rename across the tree leaves a broken import in every file that aliases the name; the codemod reports success.

## Done when

A `rename-identifier` cross-file case with an aliased value import renames the specifier's imported name and keeps the alias, red before the fix, under `pnpm test:tools tests/tooling/codemods/fixtures.suite.repo.int.test.ts`.

## Evidence

Filled at landing: what ran and where its output is.
