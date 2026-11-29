---
kind: work
status: doing
updated: 2026-11-29
priority: P3
challenge: D
area: chat
lane: wt/agent-a475cc31a5b2a225e
plan: unwired-code
---

# The reaction picker's popup drops the data attributes nothing reads

## What

Remove the `data-chat-id` and `data-variant-id` attributes the reaction picker spreads through `ContentDialogProps.popupProps` (`packages/client/src/components/content-dialog.tsx`), which no selector, stylesheet, test or tool reads.

## Why

The unwired graph's DOM pass finds no reader for either attribute.

## Done when

Neither attribute is rendered, the reaction picker CTs pass, and the graph reports neither row.

## Evidence

Filled at landing: what ran and where its output is.
