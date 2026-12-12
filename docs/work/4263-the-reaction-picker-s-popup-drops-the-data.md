---
kind: work
status: open
updated: 2026-12-01
priority: P3
challenge: C
scores: 1,1,0,2,1
area: chat
plan: unwired-code
---

# The reaction picker's popup drops the data attributes nothing reads

## What

Replace the reaction picker CT locator at `pickerFor` in `tests/client/features/chat/components/reaction-picker.ct.tsx`, which finds the picker by `data-chat-id` and `data-variant-id`, with a stable semantic locator; then remove both attributes from `ContentDialogProps.popupProps` (`packages/client/src/components/content-dialog.tsx`) and the spread in `reaction-picker.tsx`, which no product selector, stylesheet or tool reads.

## Why

The unwired graph's DOM pass finds no product reader for either attribute, but the CT locator reads them, so the attributes cannot go until the test stops depending on them.

## Done when

The CT finds the picker without either attribute, both attributes are gone from the tree, the reaction picker CTs pass, and the graph reports neither row.

## Evidence

Filled at landing: what ran and where its output is.
