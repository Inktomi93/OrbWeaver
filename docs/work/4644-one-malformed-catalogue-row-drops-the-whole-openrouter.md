---
kind: bug
status: doing
updated: 2026-12-03
priority: P2
challenge: B
scores: 1,2,2,2,1
area: inference
lane: catalog-decoder
plan: model-facts
---

# One malformed catalogue row drops the whole OpenRouter or Google list

## What

`packages/inference/src/catalog/openrouter.ts:170` and `packages/inference/src/catalog/google.ts:71` parse the whole list in one call, so a single row the schema cannot read throws and the entire catalogue is lost. Only `catalog/endpoint.ts:186-191` decodes per row and skips with a report.

## Why

Vendor catalogues add and retire fields without notice; one bad row should cost that row, not every model the user can pick. It also makes the plan's promise that an unreadable entry is skipped and reported false on the two catalogues that matter most.

## Done when

The OpenRouter and Google list decoders read each row separately, skip an unreadable row with a reported reason, keep the rest of the catalogue usable, and a case feeds a list with one malformed row and asserts the survivors plus the report.

## Evidence

Filled at landing: what ran and where its output is.
