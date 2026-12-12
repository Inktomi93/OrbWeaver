---
kind: bug
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 2,1,0,0,2
area: tooling
plan: typed-enforcers
---

# Extend the unsafe cast rule beyond package sources

## What

Mount `orb/no-unsafe-cast` on tests, tooling and scripts. Add the globs beside the packages mount in `eslint.config.ts` (the block that lists `packages/*/src/**/*.{ts,tsx}` for `orb/no-unsafe-cast`). The rule calls `requireTypeServices` and refuses to run without a typed program, so confirm each mounted glob has one first: test files already run typed through `TEST_TYPED_SOURCE`; check `tooling/src/**` and `scripts/**` the same way, and add the project where one is missing. Turn the rule on, list the live findings, then fix every site by class. `JSON.parse(x) as T` becomes a parse through the schema that owns `T`: a `T` with no schema gets one in its type home (the type-homes table in `docs/law/Spine-TypeScript-and-Patterns.md`), and a tool that reads a file takes the schema as a parameter, so `readJson` in `tooling/src/snap/lib/run-finding-common.ts` stops returning a bare `unknown` its callers cast. `x as unknown as T` becomes a typed builder: the fixture builders in `tests/support/node/factories/rows.ts` and their siblings return the typed value, so no call site casts. An untyped value named as an object becomes a guard such as `isPlainObject` in `packages/kit/src/guards/index.ts`. A cast that is the boundary itself (an untyped global, a thread message) is an `UNSAFE_CAST_HOMES` entry in `tooling/src/eslint/unsafe-cast.ts` with its reason. Do not add a baseline or a disable for a real finding. Update law 1 in `docs/law/Spine-TypeScript-and-Patterns.md` to name the covered trees. The call-shape rewrite for `JSON.parse(x) as T` can be a plan-driven codemod that copies `tooling/src/codemods/strict-object-sites` (a JSON plan of site keys, with the schema name per site); choosing and writing each schema is per-site work.

Codemod: partial, as a mass migration under `.claude/skills/codemod/SKILL.md`. The census is the mounted rule's findings. The plan maps each `JSON.parse(x) as T` site to the schema that owns `T`; the rewrite turns a mapped site into a parse through that schema, copied from `tooling/src/codemods/strict-object-sites` (a JSON plan of site keys). A site whose `T` has no schema, and every `as unknown as T`, goes to review, since the owner must exist before a codemod moves a site to it. Close with the rule on at zero.

Design corrections: when a `T` has no schema, pick the source by law 2 (3748): a documented contract keeps `T` and its new schema is linked with `toZod<T>()`; an internal `T` is replaced by the new schema's `z.infer`. Every new schema in tooling declares its object mode (3119), so land 3119's mount first. A script schema lives beside the function that reads it (D331), since `scripts/` has no type home.

## Why

A cast in a test or a tool asserts a shape nothing checks. A fixture can drift from the contract it claims to build, and a tool can read a malformed file as a typed value. The gate reaches package sources only, so these trees pass it.

## Done when

`orb/no-unsafe-cast` is on for tests, tooling and scripts and `pnpm lint:eslint:parts` reports zero findings for it, with no baseline, no disable for a real finding and no new `UNSAFE_CAST_HOMES` entry without a stated boundary reason. `tests/tooling/eslint-no-unsafe-cast.test.ts` gains a case that the mount covers a tests path and a tooling path. `JSON.parse(...) as T` and `as unknown as T` are at zero in those trees. Law 1 names the covered trees.

## Evidence

Filled at landing: what ran and where its output is.
