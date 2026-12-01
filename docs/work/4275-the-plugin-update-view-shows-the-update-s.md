---
kind: bug
status: open
updated: 2026-12-01
priority: P3
challenge: B
scores: 2,1,1,2,0
area: plugins
plan: unwired-code
---

# The plugin update view shows the update's source and bundle hash

## What

Wire `PluginUpdateCheck.source` and `bundleHash` (`packages/server/src/domain/plugin/contract/results.ts`) into the plugin row's update view, so the user sees where an update comes from and which bundle it is. Owner ruling: wire, not delete.

## Why

The owner verdict named `plugin-row-leaves.tsx` reads that belong to the stored-upgrade preview, a different type.

## Done when

The plugin row's update view shows the source and bundle hash, with a CT; the graph reports no `PluginUpdateCheck` row.

## Evidence

Filled at landing: what ran and where its output is.
