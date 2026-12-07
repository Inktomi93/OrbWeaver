---
kind: work
status: doing
updated: 2026-12-07
priority: P2
challenge: C
scores: 2,0,1,0,0
area: inference
lane: wt/agent-ad7c2b18d7c71887b
plan: model-facts
---

# Roles build every wire's backend and judge the runtime and a missing connection by type

## What

- `packages/inference/src/roles/backends.ts:128` `buildBackends`: build `built` as a `Record<Wire, ProviderBackend | undefined>` and walk `WIRES`.
- `roles/runtime-reads.ts:208` `providersAvailable`: judge `runtime-missing` by `WIRE_DEFS[wire].runtime`, the rule `resolve/availability.ts:63` uses.
- `roles/role-clients.ts:130` `resolved`: `err instanceof NoConnectionError`.
  P3 pointers: reports/inference-crunch/shard-8.md lines 27, 55, 57, 63, 65, 67, 73, 99, 107-113

## Why

A new wire compiles without a registry entry, and the no-connection answer depends on a hand-set `name` string.

## Done when

A plant that adds a `Wire` member fails tsc at `buildBackends`, and rg finds no `.name === "NoConnectionError"` under `packages/inference/src`.

## Evidence

Filled at landing: what ran and where its output is.
