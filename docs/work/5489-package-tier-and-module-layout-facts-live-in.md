---
kind: tooling
status: open
updated: 2026-12-14
priority: P2
challenge: A
scores: 3,1,2,1,3
area: tooling
plan: package-and-domain-layering
---

# Package, tier and module layout facts live in shared facts, and every rule and scan reads them

## What

Make `tooling/src/floor/shared-facts/` the one home of the package list and rank, the server tier names, the source roots and the module shapes, and derive every copy from it. Copies: `SERVER_TIERS` in `placement.ts` against `GROUPING_DIRS.server` in `module-shapes.ts`; the package tables `CAKE`, `PACKAGE_DIRECTION` and `BROWSER_PACKAGE_SRC`, the source-root regexes, `moduleShapes` and the ui group list in `.dependency-cruiser.ts`; `PACKAGE_READS` and `packageOf` in `tooling/src/eslint/test-labels.ts`; the package lists in `eslint.config.ts`; the roots and the door-held `moduleOf` in `tooling/src/unwired/scans/shapes/function-destinations.ts`; the absolute-path difference between `SOURCE_PATH` and `PACKAGE_SOURCE`. Compare each case by case before folding (`.claude/rules/tooling.md`). Evidence: `reports/scout/2026-12-14-sf1-shared-facts.md` and `reports/scout/2026-12-14-sf2-sf3-configs.md`.

## Why

Owner ruling: rules follow a proper cake. The ports tier landed with its layer rules unchanged because the tier names live in several hand copies, so one copy moved and the rules did not.

## Done when

Each fact named above has one definition, every listed reader imports it, a planted new server tier or package added only to shared facts reaches the dependency rules and the scans, and `pnpm depcruise` and the unwired suites pass.

## Evidence

Filled at landing: what ran and where its output is.
