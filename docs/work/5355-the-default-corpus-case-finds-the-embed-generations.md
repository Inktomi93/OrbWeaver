---
kind: bug
status: open
updated: 2026-12-12
priority: P2
challenge: C
scores: 1,1,1,1,1
area: tests
---

# The default corpus case finds the embed generations table

## What

`tests/support/node/corpus-server.int.test.ts` case "the default corpus resumes native plugin ownership, public registrations and disable cleanup under fresh cookies" gets a 503 from `chat.send` because the corpus database has no `embed_generations` table (`no such table: embed_generations`), at one worker on main after 99447c5cf5. Find whether the published corpus predates migration 0062 or the corpus build skips it, then republish or fix the build.

## Why

A corpus missing a live table makes every corpus-backed case answer from the wrong schema.

## Done when

The case passes on main, and the corpus build fails when the published corpus lacks a table the migrations create.

## Evidence

Filled at landing: what ran and where its output is.
