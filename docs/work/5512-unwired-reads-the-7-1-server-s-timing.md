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

Evidence in `reports/scout/2026-12-14-peer-typescript-go-api.md` (deja:97933d8c-900f-4f62-977c-25fff656bf66), read from an older commit; a re-check against the release is in flight, so verify each claim first. Read the TypeScript 7.1-rc API server: `git clone --depth 1 --branch v7.1-rc https://github.com/microsoft/TypeScript`, then `tsc/internal/api/session.go`, `proto.go` and `session_batch_test.go`. Facts to apply once confirmed: one persistent checker answers every API query one at a time, so keep one snapshot and one project for the whole run (a new program gets a cold checker); symbol answers carry a handle string per declaration; `getSymbolsAtPositions` and `getTypesAtPositions` take many offsets in one file; the server's timing option and the client's timing info split server time from transport. In ours (`tooling/src/unwired/engine/native.ts`, `session.ts`, `watch.ts`), print the timing split per phase on the heartbeat, confirm one snapshot per run, and move bulk position questions onto the position forms.

## Why

Without the server's own timing the run cannot tell checker time from transport and Node time, so every speed change is a guess.

## Done when

The heartbeat prints server time, transport time and request count per phase on a real run, a test proves one snapshot serves the whole build, and each changed pass reports its round count before and after.

## Evidence

Filled at landing: what ran and where its output is.
