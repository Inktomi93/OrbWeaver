---
kind: bug
status: open
updated: 2026-11-28
priority: P1
challenge: S
area: security
---

# CEL evaluation is bounded and its regex runs through the guarded path

## What

The header of packages/kit/src/cel/index.ts says CEL is linear-time so the 2 KiB parse cap is the whole budget, but cel-js string.matches is an unguarded backtracking RegExp (29 characters of ^(a+)+$ blocked the thread for 10.5 s) and nested comprehensions are polynomial (46 bytes took 1 s over a 200-element list); the wrapper passes no limits. {{expr::...}} is a registered macro and the chat engine does not neutralize macros in card text, so an imported card may reach it during prompt assembly.

## Why

If card text reaches the expr macro on the server, a downloaded card hangs the event loop on every turn for every user; automation predicates are a self-DoS.

## Done when

A trace states whether imported card text reaches the expr handler on the server; matches runs through the kit/regex guarded path; CEL evaluation is bounded (a step or nesting cap, or a deadline off the main thread); the false header claim is gone; red-first tests reproduce both slow cases and prove they now refuse or time out within the bound.

## Evidence

Filled at landing: what ran and where its output is.
