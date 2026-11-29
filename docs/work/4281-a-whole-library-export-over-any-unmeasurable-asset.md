---
kind: bug
status: open
updated: 2026-11-29
priority: P3
challenge: C
area: export
plan: unwired-code
---

# A whole-library export over any unmeasurable asset reference names the row and finishes

## What

Make the library export pass over any row whose asset reference the collector cannot measure, such as a card background or chat metadata it cannot read, and name that row in `export-report.json`, as it now does for an unreadable settings row.

## Why

Such a row still throws mid-zip-stream, so the download breaks with nothing shown.

## Done when

An export over each unmeasurable shape finishes and names the row in the report, with a red-first test through the export route.

## Evidence

Filled at landing: what ran and where its output is.
