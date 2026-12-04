---
kind: work
status: open
updated: 2026-12-04
priority: P2
challenge: A
scores: 2,2,2,2,2
area: inference
plan: model-facts
---

# A second inference package is scaffolded with the target tree and its workspace rows

## What

The revamp is built beside `packages/inference` rather than inside it, so nothing half-built sits in the live path across sessions. **The gates land before the first source file**: one commit adds the new package to every rule that names packages by hand, with the strictest setting and no exemption carried over from the old package, and the tree is empty at that commit so every rule is green at zero. Only then does the first file arrive.

## Why

The rules are what stops this becoming spaghetti, and a package that grows first and is linted later loses the one thing that would have shaped it. A new package also gets the old package's exemptions for free if nobody checks — the old one is missing knip's entry-export read and classifies two of nine areas — so copying it would inherit both holes.

## Done when

One commit, with no `src/` file yet, adds the package to: `eslint.config.ts`'s named lists (`AUTHORED_SRC`, `PRINCIPAL_SCOPE`, the egress trio `no-raw-egress`/`no-raw-http-client`/`sole-env-reader`, the syntax blocks `SERVER_SYNTAX` and `CLOCK_SYNTAX`, `assumes-single-replica`/`no-module-state`/`detached-work-traced`, `wire-json-parsed-at-consumer`, `scrubber-home`, `no-blind-catch`, `trpc-output-declared-keys`) and to `no-hardcoded-side-gen-sampling` with 4680's scope; the dependency-cruiser `CAKE` row, `PACKAGE_DIRECTION`, `GROUPING_DIRS`, `SUBPATH_MODULES`, `PACKAGE_DOORS`, `LAYER_DIRECTION` tier block, `providers-public-surface-only`, `infra-strategy-isolation`, the credential firewall, `MODULE_LOADER_RESOLVERS`, and both `packageTestMirrorRules` rows for its test mirror; knip's workspace entry with `includeEntryExports: true`; the tsconfig programs; and biome's naming-convention entries for any file that echoes vendor JSON. Its manifest declares `@orb/contracts` and `@orb/kit` and nothing else, so `noUndeclaredDependencies` is the dependency law from the first file. Then the first source file lands with every rule already applied, and a case asserts the gate rows name the new package.

## Evidence

Filled at landing: what ran and where its output is.
