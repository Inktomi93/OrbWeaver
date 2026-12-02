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

# loop.ts build lifecycle guards survive mutation

## What

Add cases for the dispose body, the busy-session guards, the disabled-buddy checks, the hatch gate, a resumed build, and the spared event record. Survivor sites: packages/server/src/domain/buddy/verbs/loop.ts:855:9, 855:19, 866:35, 867:7, 873:35, 874:18, 875:7, 893:23, 920:9, 920:37, 921:7, 1027:7 (two mutants), 1027:66, 1230:9, 1242:9, 1242:49, 1245:12, 1245:36, 1245:91, 1275:23 (three mutants), 1276:99, 1293:11, 1293:39, 1294:9.

## Why

Twenty-eight survivors in the guards that keep one build per session, refuse a disabled buddy, require a hatched familiar, and dispose the build; a regression here starts a second build or runs against the wrong configuration.

## Done when

The twenty-eight listed mutants are killed.

## Evidence

Filled at landing: what ran and where its output is.
