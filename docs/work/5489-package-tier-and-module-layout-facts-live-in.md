---
kind: tooling
status: doing
updated: 2026-12-14
priority: P2
challenge: A
scores: 3,1,2,1,3
area: tooling
lane: wt/agent-a0a92e1632dc819a9
plan: package-and-domain-layering
---

# Package, tier and module layout facts live in shared facts, and every rule and scan reads them

## What

Make `tooling/src/floor/shared-facts/` the one home of the package list and rank, the server tier names, the source roots and the module shapes, and derive every copy from it. Copies: `SERVER_TIERS` in `placement.ts` against `GROUPING_DIRS.server` in `module-shapes.ts`; the package tables `CAKE`, `PACKAGE_DIRECTION` and `BROWSER_PACKAGE_SRC`, the source-root regexes, `moduleShapes` and the ui group list in `.dependency-cruiser.ts`; `PACKAGE_READS` and `packageOf` in `tooling/src/eslint/test-labels.ts` (it already disagrees with `CAKE`: `server` lacks `default-content`, `showcase-plugins` and `workbench`, and `db`, `workbench` and the plugin packages have no row); the package lists, the module and package-root door globs in `eslint.config.ts`, which read `package-doors.ts`; the roots and the door-held `moduleOf` in `tooling/src/unwired/scans/shapes/function-destinations.ts`; the absolute-path difference between `SOURCE_PATH` and `PACKAGE_SOURCE`. Compare each case by case before folding (`.claude/rules/tooling.md`). Evidence: `reports/scout/2026-12-14-sf1-shared-facts.md` and `reports/scout/2026-12-14-sf2-sf3-configs.md`.

Cake tables (deja:97933d8c-900f-4f62-977c-25fff656bf66), lowest first, each generating one dependency rule per band: `PACKAGE_CAKE` and `REPO_LAYERS`, in a new shared-facts packages module; exported `SERVER_TIERS` with the server entry rows in `placement.ts`; backends rows beside `INFERENCE_TIERS`; `UI_AREAS`; client tiers; contracts tiers; db tiers; `DOMAIN_TEMPLATE`; `CYCLE_AREAS`; `LAZY_LOADERS`; `LICENSES_ALLOWED`. Generate the server, entry, backends, ui, package and repo families from them and delete the hand rows they replace; each is at zero today. The generator and every table are drafted in the cake lane's `reports/lanes/cbcake-candidate.dependency-cruiser.ts` and `cbcake-dependency-cake.md`.

The workspace members come from `pnpm-workspace.yaml` and each member's `package.json` `name`, never from a `packages/*` glob, so `@orb/testkit` (`tests/support`) and `@orb/tooling` stop falling out of derived lists (owner, deja:97933d8c-900f-4f62-977c-25fff656bf66). Beside `PACKAGE_CAKE`, a bridges table names each declared workspace dependency that is not a code edge, with what it carries and why: client on server for the router type, showcase-plugins on plugin-sdk for author types, and server on plugin-sdk for files, because `packages/server/src/entry/compose/buddy-mounts.ts` resolves the SDK manifest at run time for the `/sdk` mount (D366). A type bridge refuses a runtime import. knip's `ignoreDependencies` reads the files bridges. Every module-resolution read (`import.meta.resolve`, `require.resolve`, `createRequire`) that reads a workspace package's files is a files bridge row.

## Why

Owner ruling: rules follow a proper cake. The ports tier landed with its layer rules unchanged because the tier names live in several hand copies, so one copy moved and the rules did not.

## Done when

Each fact named above has one definition, every listed reader imports it, no rule in `.dependency-cruiser.ts` spells a tier or package list, a planted new server tier or package added only to shared facts reaches the dependency rules and the scans, a `tests/tooling` check fails when a member's declared `@orb/*` dependencies differ from what the cake and bridges allow in either direction or when a files bridge's reader no longer resolves its package, and `pnpm depcruise` and the unwired suites pass.

## Evidence

Filled at landing: what ran and where its output is.
