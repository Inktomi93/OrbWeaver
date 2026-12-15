---
kind: tooling
status: open
updated: 2026-12-15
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

Run 9 (`main-all9` in the claude-b job folder, from a dump, every scan but dom): exit clean in about 16 minutes against an hour for a full build, so `--from` already gives the fast loop for every scan but dom. Two gaps it showed: the one stall line said `pass=none` for a 128 s block in the scan stage, so that work names no pass; and the `lens times` line prints when each scan finished while they run interleaved, so no scan has its own cost. Each scan needs its own request, server-time and fetched-node counters on the heartbeat and in the report.

How a growth test here should look, for whoever builds it: copy `tests/tooling/unwired/held-label-growth.int.test.ts`. Plant the same shape at N and at 2N with `tests/tooling/unwired/_planted.ts`, read the scan's own work counter, and assert the ratio stays near two. Run it on the parent of the fix and record it red. Drive it through `runCli` whenever module loading is part of the path, because Vitest's loader hid the tailwindcss break that only the CLI showed. Never assert a wall time, never fit a bound to the planted size, and never add an export or door to reach a counter: if the report or heartbeat does not carry it, adding it to the report is part of the work.
