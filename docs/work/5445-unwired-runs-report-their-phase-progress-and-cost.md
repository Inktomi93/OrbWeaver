---
kind: tooling
status: doing
updated: 2026-12-14
priority: P1
challenge: B
scores: 2,1,1,1,1
area: tooling
lane: wt/agent-a5c59b312143b0ec1
plan: unwired-code
---

# Unwired runs report their phase, progress and cost while they run

## What

A run prints a line as each phase and scan starts and ends, with wall time and memory, and a heartbeat every thirty seconds during a phase naming the phase and scan, checker requests sent, held-text steps, memo sizes, heap use (`v8.getHeapStatistics`) and event-loop use (`perf_hooks.eventLoopUtilization`), so the heartbeat shows whether the run is busy in its own code or waiting on the compiler. `--profile=cpu` uses the in-process `v8.startCpuProfile` and writes the profile so far on SIGINT, SIGTERM and SIGUSR2 without needing a clean exit, for both the Node profile and the compiler's (`api.debug.stopCPUProfile`); SIGUSR2 also writes `process.report.writeReport` with the current stack. `--profile=gc` records collector passes and time with `v8.GCProfiler`. The run starts with `--trace-sigint` and a heap snapshot near the heap limit. The compiler side uses the TypeScript 7.1 API it already exposes and the tool does not yet read: `resetTimingInfo` at each phase and scan start gives that span's compiler requests, server time and bytes; `program.getStatistics` gives node, symbol, type, instantiation and relation-cache counts per phase; the timing totals' `nodesMaterialized` and `nodesFetched` are printed beside them. Stored runs record each scan's wall time, step counts and compiler totals.

## Why

A whole-tree run went silent in graph-dom for fifteen minutes and its profile was lost on the kill; the hotspot was found only by attaching an inspector by hand. The owner calls this tool the lifeblood of codemods, and debugging it should not take guessing.

## Done when

A run shows a start and end line per phase and scan and a heartbeat during long phases; a run killed mid-scan leaves a CPU profile on disk; a stored run lists per-scan wall time and steps; the unwired suite has a case for each.

## Evidence

Filled at landing: what ran and where its output is.
