---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: C
scores: 1,1,1,1,1
area: tests
lane: mutation-sweeps
plan: buddy
---

# workspacePath and workspaceFilesRefusal cap boundaries and message branches survive

## What

Add unit cases at exactly WORK_PATH_CHARS_MAX, WORK_FILES_MAX and WORK_BYTES_MAX (and one past), a multi-entry byte sum, and the outside/file-cap/byte-cap refusal branches. Survivor sites: packages/workbench/src/paths.ts:33:7, 33:27, 61:7 (two mutants), 61:36, 62:12, 67:14, 73:60, 74:10 (two mutants), 74:35.

## Why

Eleven survivors/no-coverage: the caps are exercised only through tests/workbench/run.int.test.ts, which the mutation sandbox refuses (see the workbench-sandbox item), so the unit suite never reaches the boundary or the refusal branches.

## Done when

The eleven listed lines are killed in a paths.ts unit run.

## Evidence

Filled at landing: what ran and where its output is.
