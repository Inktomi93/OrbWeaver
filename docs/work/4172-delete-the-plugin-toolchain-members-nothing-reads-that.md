---
kind: work
status: doing
updated: 2026-11-28
priority: P3
challenge: C
area: plugin-toolchain
lane: wt/agent-a443c924bc3c4031b
plan: unwired-code
---

# Delete the plugin-toolchain members nothing reads that the unwired judge pass found

## What

- `ManifestFile.manifest` (packages/plugin-toolchain/src/index.ts): written at plugin-toolchain/src/index.ts:479; the only consumer (index.ts:562-575) takes bytes; the parsed manifest is already checked inside compileWithManifest

## Why

Each member is written or declared and no production code reads it; the graph row, an ast-grep property-read sweep over ts and tsx and a literal rg found no reader outside tests. A dead member hides the live shape from the next author.

## Done when

Every listed member and its writers are gone; a scoped unwired graph run over the package reports none of the listed keys; the affected suites pass.

## Evidence

Filled at landing: what ran and where its output is.
