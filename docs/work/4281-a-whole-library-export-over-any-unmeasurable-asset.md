---
kind: bug
status: open
updated: 2026-12-01
priority: P3
challenge: C
scores: 1,1,1,1,0
area: export
plan: unwired-code
---

# A whole-library export over any unmeasurable asset reference names the row and finishes

## What

Make the library export pass over any row the collector cannot measure and name it in `export-report.json`, as it does for an unreadable settings row: a card background or chat metadata it cannot read, and a settings blob that is valid JSON of the wrong shape (`asset-refs.ts` skips only a zero-valid blob, so a wrong-shape blob throws inside `zip.ts` after HTTP 200 and cuts the download).

## Why

Such a row still throws mid-zip-stream, so the download breaks with nothing shown.

## Done when

An export over each unmeasurable shape finishes and names the row in the report, with a red-first test through the export route.

## Evidence

Filled at landing: what ran and where its output is.
