---
kind: work
status: open
updated: 2026-12-06
priority: P3
challenge: D
scores: 1,0,0,1,0
area: client
plan: model-facts
---

# Settings-restore notes leftovers: stale headers, a second leaf-key match and missing cases

## What

P3s from the client polish review (deja:46c4a72e-b143-4127-90fd-269d7193fc55): the headers of `packages/server/src/domain/settings/verbs/import-user-settings.ts` and the import report summary component describe the old behaviour; `settingNoteLabel` restates the settings catalog's leaf-key match; no case keeps a non-setting note in `notes`, none has zero rejected settings or the `default` outcome, no CT covers nested-path labels or the raw-path fallback, and no test shows the response id under a portrait-number skin; suspicion that two settings files rejecting one path collide in the keyed list.

## Why

Stale headers and a second match invite the wrong edit; the missing cases leave surviving mutants.

## Done when

Headers match the code; the label reads the catalog's one match; each listed case exists and kills its mutant; the duplicate-path suspicion is reproduced and keyed apart or recorded unreachable.

## Evidence

Filled at landing: what ran and where its output is.
