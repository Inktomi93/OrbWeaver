---
kind: work
status: doing
updated: 2026-12-02
priority: P2
challenge: A
scores: 2,2,2,2,2
area: tests
lane: mutation-followup-2
plan: buddy
---

# loop.ts send field forwarding is unasserted

## What

Add cases for the forwarded content fields (cacheBreakpointDepth, tools, onDelta, buddyStep), the resolveChat params, the tool-name list, and thoughtSignature. Survivor sites: packages/server/src/domain/buddy/verbs/loop.ts:233:9, 234:9, 235:9, 236:9, 517:57, 521:65, 557:17, 557:60.

## Why

Eight survivors: dropping any of these fields from the chat turn changes no test's answer, so the wire the model sees is unproven.

## Done when

The eight listed mutants are killed.

## Evidence

Filled at landing: what ran and where its output is.
