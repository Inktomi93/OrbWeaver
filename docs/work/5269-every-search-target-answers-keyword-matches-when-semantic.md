---
kind: work
status: open
updated: 2026-12-13
priority: P2
challenge: B
scores: 2,2,1,1,2
area: search
plan: search-behavior
---

# Every search target answers keyword matches when semantic search cannot serve

## What

Owner: "show indexing and do dumb search as fallback" (deja:bf25abe9-2547-406e-bdac-86038ecedfb0). The 0292 fallback answers keyword hits only for card targets, through the MiniSearch field index in `packages/server/src/domain/search/substrate/field-index.ts`. Give digests, segments, image captions, document chunks and discover the same fallback through a text match over their stored rows (SQLite FTS5 or a bounded `LIKE`), scoped by the same persistence rules each target's semantic read applies, with no new in-memory index.

## Why

Today those targets only say why they cannot search, so a reader mid-index or with a down embed model finds nothing in their memories or documents.

## Done when

- [ ] Each target returns scope-exact keyword hits with the cause state while semantic search cannot serve, proven per target through the composed root, including a test that another member's rows never appear.
- [ ] No new per-owner in-memory index is held.

## Evidence

Filled at landing: what ran and where its output is.
