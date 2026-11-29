---
kind: bug
status: open
updated: 2026-11-29
priority: P3
challenge: C
area: plugins
plan: unwired-code
---

# Plugin update checks stop sending a source and bundle hash the client never reads

## What

Resolve `PluginUpdateCheck.source` and `bundleHash` (`packages/server/src/domain/plugin/contract/results.ts`): the client reads only status, newVersion and sourceCommit; show them or drop them from the options.

## Why

The owner verdict named `plugin-row-leaves.tsx` reads that belong to the stored-upgrade preview, a different type.

## Done when

The client shows the fields with a CT, or the options drop them, and the graph reports no `PluginUpdateCheck` row.

## Evidence

Filled at landing: what ran and where its output is.
