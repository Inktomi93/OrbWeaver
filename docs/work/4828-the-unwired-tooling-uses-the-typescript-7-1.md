---
kind: tooling
status: open
updated: 2026-12-13
priority: P3
challenge: C
scores: 1,1,1,1,1
area: tooling
plan: major-dep-upgrades
---

# The unwired tooling uses the TypeScript 7.1 AST and checker helpers instead of hand walks

## What

The 7.1 release candidate adds `findAncestor`, `getCombinedNodeFlags` and `canHaveModifiers` to `@typescript/native/ast` and `isUniqueESSymbolType` with a `UniqueESSymbolType` and `ConditionalTypeRoot` to the checker API. The unwired tooling hand-rolls each: the const-declaration test `isVariableDeclarationList(parent) && hasFlag(parent.flags, NodeFlags.Const)` in `tooling/src/unwired/engine/open-sends.ts`, `tooling/src/unwired/engine/stand-ins.ts`, `tooling/src/unwired/scans/params/params.ts` and `tooling/src/unwired/engine/build.ts`; the parent-walk loops in `tooling/src/unwired/questions/worlds-check.ts`, `tooling/src/unwired/engine/flows.ts` and `tooling/src/unwired/engine/literal-hits.ts`; the export-modifier read in `tooling/src/unwired/ports/forgotten-exports.ts`; and the `__@` name parse for unique-symbol members in `tooling/src/unwired/engine/native.ts`. Replace each with the shipped helper where it answers the same question, comparing case by case per `.claude/rules/tooling.md` (shared code facts and readers). Lands after 4822 moves the native compiler to 7.1.

## Why

Owner asked whether the 7.1 additions help the unwired tool; four copies of one const test and a name-string parse are the twin shape the repo folds.

## Done when

Each listed site calls the 7.1 helper or the report records why the helper answers differently; `tests/tooling/unwired` passes; the unique-symbol lookup keeps its members found, with a case.

## Evidence

Filled at landing: what ran and where its output is.
