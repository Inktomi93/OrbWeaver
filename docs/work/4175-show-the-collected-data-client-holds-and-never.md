---
kind: work
status: doing
updated: 2026-11-28
priority: P3
challenge: C
area: client
lane: wt/agent-ad75902bc6a995206
plan: unwired-code
---

# Show the collected data client holds and never displays that the unwired judge pass found

## What

- `StoppedDisplayScript.reason` (packages/client/src/lib/display-script-stops.ts): the browser records why it stopped a display script (client lib/display-script-stops.ts:118), and the stop notice never says why
- `ShareLinkMemory.changed.*` (packages/client/src/features/user-admin/lib/share-model.ts): the share card remembers the last relay link and records from and to when it changes (client user-admin/lib/share-model.ts:168), and never tells the host the link changed

## Why

The app collects this data and never shows it. Data the app collects and never shows is a product item, not a delete (owner ruling).

## Done when

Each listed member is shown on the surface named beside it, with a test that reads it there; a scoped unwired graph run reports none of the listed keys.

## Evidence

Filled at landing: what ran and where its output is.
