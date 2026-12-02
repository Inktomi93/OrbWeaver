---
kind: work
status: doing
updated: 2026-12-02
priority: P2
challenge: A
scores: 2,2,2,2,2
area: tests
lane: mutation-followup
plan: buddy
---

# loop.ts compaction cause, refusal and threshold survive mutation

## What

Add loop cases for a manual vs automatic compaction cause, a StructuredOutputError, the COMPACT_AT_SHARE/room boundary, a refused compaction, and the preamble handed to compactSession. Survivor sites: packages/server/src/domain/buddy/verbs/loop.ts:245:9, 292:9, 296:48 (three mutants), 307:13, 457:31, 457:51, 461:7, 584:40, 1300:105, 1311:90.

## Why

Twelve mutants survive or go uncovered in the compaction decision; the suites never drive the manual cause, the refused branch, the exact share/room boundary, or a non-empty preamble.

## Done when

pnpm test:mutation packages/server/src/domain/buddy/verbs/loop.ts --tests \<the file's 13 node @subject suites> kills the twelve listed mutants.

## Evidence

Filled at landing: what ran and where its output is.
