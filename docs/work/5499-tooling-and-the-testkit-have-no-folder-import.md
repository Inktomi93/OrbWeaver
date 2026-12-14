---
kind: tooling
status: open
updated: 2026-12-14
priority: P3
challenge: B
scores: 2,1,2,1,1
area: tooling
plan: package-and-domain-layering
---

# Tooling and the testkit have no folder import cycle

## What

The cake measurement (deja:97933d8c-900f-4f62-977c-25fff656bf66) found folder cycles inside `tooling/src/floor`, `tooling/src/snap` and `tooling/src/doc`, and between `tests/support/node/chat` and `tests/support/node/factories`. Testkit self-tests under `tests/support/` import `scripts/` and test trees, which closes folder cycles through the testkit. Break each cycle, then turn on `folder-cycle-tooling` and `folder-cycle-testkit` from the cake lane's candidate config.

## Why

A folder cycle names no owner for the shared half, and the testkit must sit below the trees that use it.

## Done when

Both folder-cycle rules are on at zero and refuse a planted cycle.

## Evidence

Filled at landing: what ran and where its output is.
