---
kind: tooling
status: open
updated: 2026-12-08
priority: P2
challenge: C
scores: 1,1,1,1,1
area: tooling
---

# A repository test fails a dependency-cruiser row or rule path that names nothing

## What

Add one repository test that loads `.dependency-cruiser.ts` and asserts that every path in its admission tables exists (`TEST_CONSTANT_HOMES`, `SERVER_TEST_REACHES`, `PACKAGE_TEST_REACHES`, `SUBPATH_LEAF_IMPORTERS`, the mount file tables, `ENTRY_DRIVERS` and the other per-file importer lists). It also asserts that every forbidden rule's `from.path` naming a concrete file or directory matches a tracked file, and that each `TEST_CONSTANT_HOMES` row's named symbols are exported by its file.

## Why

`docs/law/inference-model-facts-detail.md` requires a moved file's row repointed and a deleted one's row deleted, and nothing checks it. A file move left the OpenRouter firewall blind and a test-constant row naming a deleted file.

## Done when

The test fails on a planted stale row and on a planted rule path that matches nothing, and passes on the tree.

## Evidence

Filled at landing: what ran and where its output is.
