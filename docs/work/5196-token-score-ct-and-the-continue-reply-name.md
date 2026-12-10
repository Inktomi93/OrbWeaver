---
kind: work
status: open
updated: 2026-12-10
priority: P3
challenge: D
scores: 0,0,0,1,0
area: client
plan: model-facts
---

# Token-score CT and the continue-reply name follow the test and names rules

## What

`tests/client` `variant-wire-logprobs.ct.tsx` asserts copied product strings; import them from their production home. `CHAT_CONTINUE_REPLY_NAME` moved into `packages/client/src/lib/adjustment-notice.ts`, out of a zero-import names module; give it back a zero-import home.

## Why

Tests import labels from production (Spine-Testing §9), and user-facing names live in zero-import modules so the DOM-less test programs can read them; the wrap-up review found both.

## Done when

The CT imports every asserted string from production, and `CHAT_CONTINUE_REPLY_NAME` is declared in a module with no imports.

## Evidence

Filled at landing: what ran and where its output is.
