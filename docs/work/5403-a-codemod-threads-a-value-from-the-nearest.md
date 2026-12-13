---
kind: tooling
status: open
updated: 2026-12-13
priority: P2
challenge: C
scores: 1,1,1,1,1
area: tooling
plan: typed-enforcers
---

# A codemod threads a value from the nearest enclosing parameter into listed call sites

## What

Build a generic native codemod under `tooling/src/codemods/` that hands each call site a plan lists a value read from its nearest enclosing parameter, such as `ctx.log` or `deps.clock`, and refuses a site that has no such parameter. Predecessor: the one-shot root-logger codemod removed in commit 23720298dd (read it from that commit's parent). Owner request relayed by primary.

## Why

Threading an injected dependency through call sites recurs, and each time it is done by hand or with a one-shot codemod that is then deleted.

## Done when

Fixtures cover the nearest binder, a shadowing inner parameter, a site with no parameter (refused) and a rerun; a dry run over the real tree reconciles against a census; the codemod skill names it.

## Evidence

Filled at landing: what ran and where its output is.
