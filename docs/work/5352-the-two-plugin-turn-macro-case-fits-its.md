---
kind: bug
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,0,1,0
area: tests
---

# The two-plugin turn macro case fits its time budget under load

## What

`tests/server/domain/chat/verbs/turn-plugin-macros.int.test.ts` case "two plugins resolve..." runs at 3.5 to 5.4 s on main and on the rv14 branch alike, against a 5 s budget, so it times out at box load 30 (`reports/lanes/2026-12-11-rv14-route-verdicts.md` leg 5). Find where the time goes, such as plugin boot or worker start, and cut it or share the booted host; do not raise the budget to hide it.

## Why

A case that brushes its budget turns every chat merge floor red under normal load.

## Done when

The case runs well under its budget at load 30, with the cause named in the commit.

## Evidence

Filled at landing: what ran and where its output is.
