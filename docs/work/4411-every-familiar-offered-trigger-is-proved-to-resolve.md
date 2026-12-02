---
kind: tooling
status: doing
updated: 2026-12-02
priority: P3
challenge: B
scores: 2,2,1,1,1
area: buddy
lane: tests-polish
plan: buddy
---

# Every familiar-offered trigger is proved to resolve a cascade depth through real events

## What

`TRIGGERS_WITHOUT_CASCADE_DEPTH` (`packages/contracts/src/buddy/index.ts:69-72`) is a hand-kept empty list; nothing proves each offered trigger resolves a depth. The fact resolver is not on the automation domain door, so the proof runs through real verbs that raise each trigger's event.

## Why

A trigger with no depth would let a familiar-made rule cascade without the bound the list claims.

## Done when

A test raises one event per offered trigger through production verbs and asserts each resolves a depth, red when a trigger's depth is removed.

## Evidence

Filled at landing: what ran and where its output is.
