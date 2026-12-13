---
kind: bug
status: open
updated: 2026-12-13
priority: P2
challenge: C
scores: 2,0,1,1,1
area: search
plan: search-behavior
---

# Server text search goes through one escaped LIKE predicate

## What

From a search inventory the owner asked for (deja:bf25abe9-2547-406e-bdac-86038ecedfb0). Chat list search (`searchPredicate` in `packages/server/src/domain/chat/persistence/queries.ts`), databank document names (`searchPredicate` in `domain/databank/persistence/queries.ts`) and discovery browse (`browseCharacters` in `domain/discovery/verbs/browse.ts`) build `%needle%` without `escapeLikeTerm` from `packages/db/src/query/like.ts`, while character and stats search escape it. Route every server substring search through one shared lowered, escaped predicate and add a lint or type guard so a raw `%${...}%` cannot come back.

## Why

A search for `50%` or `a_b` matches the wrong rows today, and five sites spell the same predicate five ways.

## Done when

- [ ] Each site searches through the one predicate, a search containing `%` or `_` matches only literally, proven per site, and a raw interpolated LIKE pattern is refused by a check.

## Evidence

Filled at landing: what ran and where its output is.
