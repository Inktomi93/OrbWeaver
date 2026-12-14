---
kind: bug
status: open
updated: 2026-12-14
priority: P3
challenge: B
scores: 2,0,2,1,1
area: ui
plan: stored-data-integrity
---

# A chat backup drops the stopped mark on a kept reply

## What

The chat-bundle codec in `packages/server/src/domain/chat/codec/bundle.ts` carries tokenProvenance but not terminalReason, so an exported chat re-imports a stopped reply as a finished one.

## Why

Backup round-trips must keep what the room showed.

## Done when

terminalReason rides the chat bundle and an export-then-import case keeps terminalReason user on the variant.

## Evidence

Filled at landing: what ran and where its output is.
