---
kind: bug
status: open
updated: 2026-12-15
priority: P3
challenge: C
scores: 1,1,1,1,0
area: tooling
plan: unwired-tool
---

# A member match of an object value still pairs the members every object or function inherits

## What

`#valueMembersOf` in `tooling/src/unwired/engine/flows.ts` looks a slot member up in the value's listed properties, and asks the named property only for a non-object value. The checker's named-property answer for an object type also returns the members every object inherits (`toString`, `constructor`, `valueOf`), and for a type with call or construct signatures the members every function inherits (`name`, `length`, `bind`, `call`), and a property list holds none of them. So a slot member of one of those names, handed an object or function value, now reads as missing instead of paired. Fetch the inherited object and function member names once, and look a member up there before calling it missing.

## Why

A slot that declares `toString` or `name` and is handed a plain object or a function records a trace origin for a member the value has, and pairs no flow between them.

## Done when

A planted slot with a `name` member handed a function value, and one with a `toString` member handed an object literal, each pair the member, red before the change; the wide-slot case in `tests/tooling/unwired/lens-cost.int.test.ts` stays under its bound.

## Evidence

Filled at landing: what ran and where its output is.
