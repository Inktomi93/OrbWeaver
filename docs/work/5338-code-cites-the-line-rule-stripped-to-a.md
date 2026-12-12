---
kind: work
status: open
updated: 2026-12-12
priority: P3
challenge: D
scores: 1,0,0,0,0
area: tooling
plan: checked-law
---

# Code cites the line rule stripped to a path get a symbol anchor where one exists

## What

The line-cite repoint stripped the cites it could not place to their path alone (listed in `reports/lanes/2026-12-11-rb18-rules-vendor-cites.md`), and the model-matrix docs (`model-matrix-anthropic.md`, `model-matrix-openai.md`) now cite `anthropicRows` or `openaiRows` without the row. Give each a symbol or the row's model id beside the table symbol, or keep it path-only with a reason. Source: rb18 drafts 4 and 5.

## Why

A path alone, or a whole table, is a weaker pointer than the symbol or row the cite meant.

## Done when

Each listed cite names a symbol or row, or its report line states why it stays path-only.

## Evidence

Filled at landing: what ran and where its output is.
