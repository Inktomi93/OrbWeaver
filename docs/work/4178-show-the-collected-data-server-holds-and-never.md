---
kind: work
status: doing
updated: 2026-11-28
priority: P3
challenge: C
area: server
lane: wt/agent-ad75902bc6a995206
plan: unwired-code
---

# Show the collected data server holds and never displays that the unwired judge pass found

## What

- `GeneratePictureOp.warnings.detail` (packages/server/src/domain/chat/contract/context.ts): the picture warnings carry a detail line the reply never shows; only code is read

## Why

The app collects this data and never shows it. Data the app collects and never shows is a product item, not a delete (owner ruling).

## Done when

Each listed member is shown on the surface named beside it, with a test that reads it there; a scoped unwired graph run reports none of the listed keys.

## Evidence

Filled at landing: what ran and where its output is.
