---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: B
scores: 1,1,2,2,1
area: tests
lane: properties
plan: buddy
---

# A buddy backup has no round-trip property over arbitrary sessions

## What

The backup/restore pair is proven by example (`backup.int.test.ts`, the restore cases) and by part bounds (`serde/buddy/buddy-part-bounds.contract.test.ts`), but never by a round trip over arbitrary data. The card serde has exactly that shape (`tests/server/primitives/serde/card/card-serde.contract.test.ts` with `exportCardFields`), and the buddy has no arbitrary at all in the `arbitraries` door.

## Why

A field the serializer adds, drops or reorders only for some shapes — empty reasoning, a null call, astral text, a snapshot with one file — passes every example case and corrupts a restore. That is the class the part-bounds case cannot see.

## Done when

An arbitrary session/agent part (through a new buddy arbitrary on the `arbitraries` door) round-trips export → parse → export byte-identically under the fixed seed, and a planted field the parser drops fails it.

## Evidence

Filled at landing: what ran and where its output is.
