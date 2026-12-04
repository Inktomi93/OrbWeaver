---
kind: bug
status: open
updated: 2026-12-04
priority: P3
challenge: C
scores: 1,0,0,1,1
area: chat
plan: model-facts
---

# The dropped-image-setting notice cannot say what was dropped and repeats

## What

The server knows which image field it dropped and its value, but the chat mapping discards both (`domain/chat/verbs/generate-image.ts`, `chat/engine/engine.ts`), so the notice in `warning-notice.ts` is generic and a turn dropping both ratio and seed raises two identical notices, which `image-ratio-seed.int.test.ts` asserts. Carry field and value on the chat bus, name them in the notice, and merge one turn's drops. Review: `reports/ux-reviewer/2026-12-04-model-facts-structured-editor.md` F5.

## Why

It contradicts the notice and notify file headers; it becomes visible the day a ratio or seed control ships.

## Done when

A turn dropping ratio and seed shows one notice naming both fields and their values, with a case.

## Evidence

Filled at landing: what ran and where its output is.
