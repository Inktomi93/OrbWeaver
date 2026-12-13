---
kind: tooling
status: open
updated: 2026-12-13
priority: P2
challenge: B
scores: 2,2,1,1,2
area: tooling
plan: typed-enforcers
---

# A codemod rewrites exactly the sites the compiler names after a type change

## What

Build a generic native codemod under `tooling/src/codemods/` that takes the compiler's diagnostics after a type change as its census and plan, and rewrites each named site by a rule chosen per diagnostic code, leaving every site the compiler does not name alone. Where `codemod/semantic` type lookups answer, they confirm the site; the compiler's diagnostics stay the census and the proof. A site no rule handles is reported, never guessed. Predecessor: the one-shot inference test cut-over codemod removed in commit 821e8f8dff (read it from that commit's parent); the owner also named a branded-handle cast codemod, which history does not hold under that name. Owner request relayed by primary: these operations keep being done by hand.

## Why

The cast chain (2196, 2109, 3083), the room claims and later 3748 each need a diagnostic-driven rewrite, and each codemod today builds its own assert mode.

## Done when

The codemod has fixtures per diagnostic-code rule with near-miss shapes, a dry run over the real tree reconciles against a `tsc` diagnostic census, a rerun after apply changes nothing, and the codemod skill names it as the way to rewrite compiler-named sites.

## Evidence

Filled at landing: what ran and where its output is.
