---
kind: work
status: open
updated: 2026-11-30
priority: P3
challenge: C
area: inference
plan: buddy
---

# The imagery verbs reach 2K and 4K output

## What

The server imagery verbs cap size presets at 1536 (`packages/server/src/domain/imagery/substrate/size.ts`), so `generatePicture` and `editImage` reach only Google's 1K tier while the inference role can send 2K and 4K. Add larger presets offered only when the bound model's `imageSizes` capability lists the tier, and refuse a requested size whose aspect ratio the model does not accept before the provider call.

## Why

Drawing your own familiar and other high-resolution pictures need the larger tiers the model already supports.

## Done when

A Google model with 2K and 4K tiers offers and produces those presets through the imagery verbs; a model without them never offers them; an unsupported aspect ratio is refused by name; tests cover each.

## Evidence

Filled at landing: what ran and where its output is.
