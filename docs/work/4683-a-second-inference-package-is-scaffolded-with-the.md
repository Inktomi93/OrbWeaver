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

The revamp is built beside `packages/inference` rather than inside it, so nothing half-built sits in the live path across sessions. The scaffold is a package whose only workspace deps are `@orb/contracts` and `@orb/kit`, laid out as the target tree, plus the rows a new package needs in the gates: the dependency-cruiser cake and subpath list (which names packages by hand), `GROUPING_DIRS`, knip's workspace entry, and a `tests/<pkg>/` mirror. Nothing in the app imports it; its only consumer until the swap is the parity harness.

## Why

Building in place spreads the change over dozens of sessions, and every intermediate commit leaves the package half-migrated — the crunch this plan exists to prevent. A second package is honest only if it has no production consumer, which keeps it a build rather than a fork.

## Done when

The package exists, typechecks, lints and passes knip with the target tree and the tier order inside it green from its first commit; the four gate rows name it; no file outside the package and its test mirror imports it, proved by a grep in a case; and its dependency list is contracts and kit alone.

## Evidence

Filled at landing: what ran and where its output is.
