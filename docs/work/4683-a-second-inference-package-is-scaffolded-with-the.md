---
kind: work
status: doing
updated: 2026-12-04
priority: P2
challenge: A
scores: 2,2,2,2,2
area: inference
lane: lane/scaffold
plan: model-facts
---

# A second inference package is scaffolded with the target tree and its workspace rows

## What

The revamp is built beside `packages/inference` rather than inside it, so nothing half-built sits in the live path across sessions. **The gates land before the first source file**: one commit adds the new package to every rule that names packages by hand, with the strictest setting and no exemption carried over from the old package, and the tree is empty at that commit so every rule is green at zero. Only then does the first file arrive.

## Why

The rules are what stops this becoming spaghetti, and a package that grows first and is linted later loses the one thing that would have shaped it. A new package also gets the old package's exemptions for free if nobody checks — the old one is missing knip's entry-export read and classifies two of nine areas — so copying it would inherit both holes.

## Done when

One commit, with no `src/` file yet, adds the package to every rule that names packages by hand — the lint lists, the dependency-cruiser cake row, `PACKAGE_DIRECTION`, `GROUPING_DIRS`, `SUBPATH_MODULES`, `PACKAGE_DOORS`, the tier block, the public-surface and strategy rules, the credential firewall, the module-loader roster and both test-mirror rows; knip with entry exports; the tsconfig programs; and the biome naming entries — at the strictest setting and with no exemption inherited. **Each row is proved by a negative control**: remove it, watch the gate stop seeing the package, put it back. The manifest declares `@orb/contracts` and `@orb/kit` and nothing else, so `noUndeclaredDependencies` is the dependency law from the first byte. Then the first source file lands, already under every rule.

## Evidence

Filled at landing: what ran and where its output is.
