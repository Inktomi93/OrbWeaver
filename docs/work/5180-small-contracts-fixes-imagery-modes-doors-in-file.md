---
kind: work
status: open
updated: 2026-12-11
priority: P3
challenge: C
scores: 1,0,1,1,1
area: contracts
plan: package-and-domain-layering
---

# Small contracts fixes: imagery modes, doors, in-file exports, databank bound name

## What

From `reports/code-reviewer/2026-12-09-contracts-package-audit.md`: build the set in `packages/server/src/domain/imagery/substrate/mode.ts` from `MULTIMODAL_MODES` instead of a restated literal (F6); make `settings/appearance.ts` its own module door and drop the empty root `.` door from `packages/contracts/package.json` (F7); un-export `impliedCatalogReader` and `sameLeaf`, drop the test copy in `tests/contracts/inference/capability/facts-wire.contract.test.ts`, decide `sniffTreeLayout` and `declaredTwiceText`, and set contracts' knip `ignoreExportsUsedInFile` to types only (F8); rename the upload maximum at `packages/server/src/domain/settings/effective-config/layer.ts` that carries a floor's name (F9).

## Why

A restated list drifts, a file door breaks the folder rule, knip cannot see in-file-only exports, and one name holds two meanings.

## Done when

Each fix lands with its suite passing, `packages/contracts/package.json` lists only directory doors, and knip reports no in-file-only contracts export.

## Evidence

Filled at landing: what ran and where its output is.
