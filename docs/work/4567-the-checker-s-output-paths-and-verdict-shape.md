---
kind: work
status: doing
updated: 2026-12-02
priority: P2
challenge: A
scores: 2,2,2,2,2
area: tests
lane: checker-door
plan: buddy
---

# The checker's output paths and verdict shape are unasserted

## What

In the check-compile suite, answer with a verdict whose artifact or obsolete path is a valid workspace path outside BUILD_OUTPUT_DIRECTORY and with one that traverses out; answer with a passing verdict whose artifact is under dist/; assert the stopped answer's exit code and its "check: " line. Survivor sites: packages/workbench/src/check-command.ts:34:21, 38:10 (three mutants), 38:58, 46:7, 46:8 (two mutants), 78:53, and the no-coverage block/messages at 46:80, 47:20, 83:22, 88:30.

## Why

Twelve mutants: the run.int.test.ts suite compiles one honest project, so the security check that every output path is a workspace path under the build directory (the file header's SECURITY note) is never shown to refuse anything, and the stopped answer's copy is never read.

## Done when

The verdict validator is its own exported module and is unit-tested directly — a dist verdict passes, an output path outside the build directory refuses the whole compile, and a traversing path refuses — killing the listed sites; the child-level sites are recorded unreachable with the reason (check-child fixes the output dir and plugin-toolchain derives every artifact from fixed entries).

## Evidence

Filled at landing: what ran and where its output is.
