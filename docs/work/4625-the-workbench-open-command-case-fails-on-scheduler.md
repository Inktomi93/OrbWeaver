---
kind: bug
status: open
updated: 2026-12-03
priority: P3
challenge: B
scores: 1,1,1,2,1
area: tests
plan: buddy
---

# The workbench open-command case fails on scheduler timing under a loaded suite

## What

`tests/workbench/escape-corpus-frames.int.test.ts`'s "a finished frame while a git commit is open stops the run and aborts the command before the run returns" asserts the ordered events `["commit aborted", "run returned"]`. Inside the full node suite it failed once with only `["run returned"]`; the same file passes alone (53/53) and the whole `tests/workbench` directory passes (253/253).

The event comes from the host's own abort listener, so the case is asserting that the listener ran before the run returned — a scheduler ordering the fixture does not force.

## Why

A barrier that flakes teaches the reader to ignore a red, and this one sits on the exact rule it checks: every end of a run aborts the open command before it returns. The proof must not depend on which frame the interpreter happened to dispatch first.

## Done when

The case forces the command open (the child waits for the host's answer before sending `fin`, or the case awaits a host-side `reached` signal) so the abort is deterministic, and it still fails if the run returns before aborting the command.

## Evidence

Filled at landing: what ran and where its output is.
