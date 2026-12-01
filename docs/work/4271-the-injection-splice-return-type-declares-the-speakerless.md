---
kind: bug
status: open
updated: 2026-12-01
priority: P3
challenge: C
scores: 1,0,0,0,2
area: chat
plan: unwired-code
---

# The injection splice return type declares the speakerless flag the names pass reads

## What

Declare `speakerless?: true` on the return type of `spliceInChatInjections` (`packages/server/src/domain/chat/assembly/injections.ts`); rows carry it and `names.ts` reads it, but the declared return drops it.

## Why

The owner verdict named readers in `context.ts` and `wire-history.ts` that read none of the flags; the read the inject-named-as-player fix relies on is invisible to the type system.

## Done when

The return type declares the flag, typecheck and the chat assembly suites pass, and the graph reports no splice or `applyNamesBehavior` speakerless row.

## Evidence

Filled at landing: what ran and where its output is.
