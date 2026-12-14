---
kind: tooling
status: open
updated: 2026-12-14
priority: P3
challenge: B
scores: 2,1,1,1,1
area: tooling
plan: package-and-domain-layering
---

# Lint and format tools share their populations and ignore lists

## What

Give Biome, ESLint, stylelint and knip one ignore list and one set of source populations from shared facts. Today the ignore lists differ: Biome skips `packages/client/owner-css-surface.ts`, `tokens/themes.gen.ts` and `vendor/quickjs-emscripten`, ESLint names none of them, and stylelint claims to match both. `LOCAL_RULE_BLOCKS` in `eslint.config.ts` respells the imported source globs inline, the type-aware population is restated beside `TEST_TYPED_SOURCE`, stylelint `SHEETS` is a hand subset of the sheets the custom-property census reads, and `INTENT_COLORS` is computed in both configs. `knip.ts` and the Biome policy import nothing from shared facts. Add a test that ties the hand globs to the tsconfigs. Build the populations from 5489's workspace reader, never a `packages/*` glob. Evidence: `reports/scout/2026-12-14-sf2-sf3-configs.md`.

## Why

Each tool decides on its own which files exist and which to skip, so a file can be formatted but not linted, or linted against no program.

## Done when

One ignore list and one population table feed every listed config, the listed differences are resolved or ruled with a reason, and a test fails when a lint population names a file no typecheck world includes.

## Evidence

Filled at landing: what ran and where its output is.
