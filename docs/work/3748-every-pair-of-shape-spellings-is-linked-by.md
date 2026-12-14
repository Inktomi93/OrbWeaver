---
kind: work
status: open
updated: 2026-12-12
priority: P2
challenge: S
scores: 3,3,1,2,3
area: contracts
plan: typed-enforcers
---

# Every pair of shape spellings is linked by the compiler under one written rule

## What

Write the rule, classify the sites, convert them, then enforce. (1) Spine-TypeScript-and-Patterns law 2 gains the rule: an internal or derived shape is schema-first with `z.infer`; a documented contract is type-first, an interface or alias in its home plus its schema wrapped in `z.toZod<T>()(schema)`, zod's own exact output check (exported from `zod` as `toZod`; no site uses it yet); a one-way link is `satisfies z.ZodType<T>` with a reason on its line from a closed set (heals stored data, stricter output, transform); a shape split by a package wall has an equality `.test-d.ts` in the package that sees both, as `tests/client/features/plugin/lib/sdk-conformance.test-d.ts` does for the plugin SDK, or moves to a package both import. (2) Census first, by the compiler: in a scratch pass wrap every `satisfies z.ZodType<T>` site (`ast-grep -p '$X satisfies z.ZodType<$$$>'` over ts and tsx; contracts holds nearly all, the rest sit in server routers, inference, kit, client, tooling and tests) in `z.toZod<T>()(…)` and run `pnpm typecheck`. A site that compiles is exact and keeps the new form. A site that fails is drift, which is fixed in the schema or the type as the shape's owner decides, or a deliberate one-way link, which keeps `satisfies` and gains its reason. Record the class of each site in the lane report. (3) Codemod: author `zod-satisfies-to-tozod` as a plan-driven transform copying `tooling/src/codemods/strict-object-sites` (it reads a JSON plan of site keys from the target directory). The plan lists only the sites that passed the scratch pass, so the codemod applies proven rewrites only. (4) Rule: a new lint rule refuses a `satisfies z.ZodType<…>` with no reason comment from the closed set. Add its law line and a lint test with a plant row per spelling (`z.ZodType`, an imported `ZodType` alias, a two-parameter `ZodType<T, I>`), and turn it on with its sites at zero. (5) Link the pairs split by a package wall: extend `tests/client/features/plugin/lib/sdk-conformance.test-d.ts` to every type the SDK publishes in the declaration files of `packages/plugin-sdk/`, and write an equality `.test-d.ts` for each other split pair (a db row restated in contracts, a tooling copy of a client shape) in a package that sees both. (6) One home each for the remaining duplicates: `COPY_SUFFIX` in `packages/client/src/features/config/components/appearance-looks-section.tsx` and in `packages/server/src/domain/settings/verbs/duplicate-theme.ts` becomes one export from `@orb/contracts/settings`, and `EMBEDDING_TASKS` in `packages/contracts/src/embeddings/accounting.ts`, which `VECTOR_TASKS` in `packages/server/src/domain/connection/substrate/embed-space.ts` aliases, derives from `tasksOfKind('embedding')` in `packages/contracts/src/inference/tasks.ts`, with a type equality check if a literal tuple must stay.

Open point: Two details. `toZod` checks the schema's output type, not its input type, so a schema with a branded input side (`typeIdSchema`, `brandedId`) is checked on the output only; default: accept that, since the brand lives on both sides by construction. The reason set is closed to three members (heals stored data, stricter output, transform); default: a fourth needs a ruling and a rule edit, not a free-text reason. A drift the exact check exposes may need an owner call on whether the schema or the type is right; the lane reports each rather than choosing silently.

Codemod: mostly, as a mass migration with assert mode. A plan-driven codemod wraps each planned `satisfies z.ZodType<T>` site in `toZod<T>()`; the typecheck is the assert step, so a site that compiles is exact and is rewritten, and a site that fails is listed under skip with its reason (heals stored data, stricter output or transform) for review. Template: `tooling/src/codemods/strict-object-sites` for the plan and `tooling/src/codemods/vars-to-infer-input` for assert mode.

Design corrections: (1) The census and the rule cover every one-way link form, not only `satisfies`: an annotated binding `const x: z.ZodType<T> = ...` and a declared return of `z.ZodType<T>` are the same class. (2) Before the codemod lands, teach the unwired graph's schema pairing (`checkedSchema` in `tooling/src/unwired/engine/sites.ts`) the `toZod<T>()(...)` wrapper, or the twins pairing silently stops; update `docs/law/unwired-graph-member-rows.md` and `docs/law/unwired-fields-scan.md` in the same change. (3) A documented contract is a shape whose named type or interface already exists in its type home; it becomes type-first with `toZod<T>()`. A shape whose type is only `z.infer` stays schema-first. (4) The one-way reason is a line comment with one of three exact spellings: `// one-way: heals stored data`, `// one-way: stricter output`, `// one-way: transform`. (5) Rewrite law 2 in `docs/law/Spine-TypeScript-and-Patterns.md` to state this stance, add the `.test-d.ts` link for a pair split by a package wall, and note beside the general `satisfies` advice that a schema link follows law 2. Sequence: after the package-and-domain-layering contracts moves, so the codemod runs once on final homes.

Zod features to use (zod 4.6.7, zod.dev API): a transform that converts both ways becomes a codec (`z.codec`, with `z.invertCodec` for the reverse), so both sides are checked and it needs no one-way reason; `toZod<T>()` checks only the output type, so a site whose input differs on purpose keeps its reason or links its input side through the runtime `z.input()` helper.

## Why

A one-way `satisfies z.ZodType<T>` lets a schema accept a key the type lacks or require a field the type makes optional, and both compile. Two spellings of one shape need a link the compiler checks both ways, and a deliberate one-way link needs to say why.

## Done when

Law 2 states the rule. The census classifies every `satisfies z.ZodType` site, every drift the exact check exposes is fixed, and every remaining `satisfies z.ZodType` carries a reason from the closed set. The new rule refuses a bare one and is on with its sites at zero, with a plant row per spelling. Each documented contract is wrapped in `z.toZod<T>()`, and each pair split by a package wall has an equality `.test-d.ts`. `tests/client/features/plugin/lib/sdk-conformance.test-d.ts` covers every published plugin SDK type. The theme copy suffix and the embedding task tuple each have one home.

## Evidence

Filled at landing: what ran and where its output is.
