---
kind: bug
status: open
updated: 2026-12-06
priority: P1
challenge: C
scores: 1,1,1,1,1
area: import
---

# A backup made with only Settings ticked cannot be restored

## What

From the visual review of the client polish lane (deja:46c4a72e-b143-4127-90fd-269d7193fc55): a backup exported with only Settings selected is refused on restore as having no SillyTavern profile; the reviewer traced it to `packages/server/src/entry/http/import-tree-zip.ts` with `packages/server/src/entry/http/import-tree.ts`, and the client builds the upload in `packages/client/src/data/import-tree-zip.ts`.

## Why

The app's own export cannot be read back by its own import.

## Done when

A settings-only backup restores through the production upload route, with a case for each single-section export the export dialog offers.

## Evidence

Filled at landing: what ran and where its output is.
