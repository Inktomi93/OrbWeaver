---
kind: work
status: open
updated: 2026-12-06
priority: P3
challenge: C
scores: 1,1,0,1,0
area: inference
plan: model-facts
---

# AI SDK version citations name the current pins

## What

From the backends lane (deja:46c4a72e-b143-4127-90fd-269d7193fc55): the SDK moved to new `ai` and provider pins, and code comments across `packages/inference` still cite the old pins beside a fact read at that version.

## Why

A cited fact stamped with an old pin claims a re-read that never happened.

## Done when

Each cited fact is re-read at the current pin and its stamp updated, or the comment is corrected where the fact moved; no comment names a pin `package.json` no longer holds.

## Evidence

Filled at landing: what ran and where its output is.
