---
kind: tooling
status: open
updated: 2026-12-14
priority: P1
challenge: B
scores: 2,1,1,1,1
area: tooling
plan: unwired-tool
---

# An unwired failure shows within minutes: progress stalls are named, the build dump survives a crash, and one scan reruns on a ledger-free slice

## What

Owner: "is there a pattern we've been hitting with the unwired tool filters that like we can start building tests for or debug more fine grain because these hour long things are killing me" (deja:97933d8c-900f-4f62-977c-25fff656bf66). The real-tree failures share one shape: a per-item walk with its own seen set over a shared graph (the link pair walk, the held texts, the dom sink reach), sized by no test, found only after a whole build. Build:

- A progress stall: the stall line in `tooling/src/unwired/engine/watch.ts` fires only when a beat arrives late, and the dom scan spun with every beat on time. Warn when a scan's progress gauges stop moving for a run of beats while work counters climb, naming the open pass; `--stall-exit` ends the run there.
- The graph dump (`tooling/src/unwired/engine/dump.ts`) is written when the build phase ends, so a crash in a scan keeps the build.
- One total-work counter per scan, on the heartbeat and in the report.
- A growth test per scan: a generated planted tree at size N and 2N, where total work at most about doubles.
- A slice run: every scan over a pinned part of the real tree (such as `packages/kit` and `packages/contracts`) against the full program, in minutes. Owner: a slice run is for testing and debug only. It never reads into or writes the ledger and changes no verdict, its output goes to its own folder, and asking for a slice with ledger writing is a config error.

## Why

Each real-tree bug surfaced only after twenty or more minutes of build, and a spin went unnamed for forty, so every fix loop cost an hour.

## Done when

A planted spin prints a stall line naming the pass within three beats and `--stall-exit` ends the run; a run killed during scans leaves a readable dump; each scan's growth test is red on the per-item walks fixed for 5454 and 5503; a slice run finishes in minutes; and a slice run asked to write the ledger is refused by a test that plants that request.

## Evidence

Filled at landing: what ran and where its output is.
