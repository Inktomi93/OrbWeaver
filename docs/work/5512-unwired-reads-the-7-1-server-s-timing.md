---
kind: tooling
status: open
updated: 2026-12-14
priority: P2
challenge: B
scores: 2,1,1,1,1
area: tooling
plan: unwired-tool
---

# Unwired reads the 7.1 server's timing and uses its cheapest request forms

## What

Evidence in `reports/scout/2026-12-14-peer-ts71rc-api.md` (deja:97933d8c-900f-4f62-977c-25fff656bf66), read from microsoft/TypeScript at tag `v7.1-rc`, the release we run: clone with `git clone --depth 1 --branch v7.1-rc https://github.com/microsoft/TypeScript`, then read the Go API session and the sync client in that clone. Facts confirmed there:

- `batchRequests` answers its items serially, and each item pays its own JSON decode, snapshot lookup and checker acquire. A batch saves round trips only.
- The plural methods (`getSymbolsAtLocations`, `getSymbolsAtPositions`, `getTypeAtLocations`, `getTypesAtPositions`, `getTypesOfSymbols`, `getSymbolsOfSourceFiles`) pay that setup once for the whole list.
- One persistent checker answers every API query; a rebuilt program gets a cold one, so keep one snapshot for the run.
- Symbol answers carry a handle string and file descriptor per declaration, with no option to omit them.
- The client's `collectTiming` (or `TS_API_TIMING_DIR`) and the server's `getServerTiming` split server time from transport.
  In ours (`tooling/src/unwired/engine/native.ts`, where `#send` packs single asks into `api.batch`), move every question that has a plural form from batch items onto one plural call per list, print the timing split per phase on the heartbeat, and confirm one snapshot per run.

## Why

Without the server's own timing the run cannot tell checker time from transport and Node time, so every speed change is a guess.

## Done when

The heartbeat prints server time, transport time and request count per phase on a real run, a test proves one snapshot serves the whole build, and each changed pass reports its round count before and after.

## Evidence

Filled at landing: what ran and where its output is.
