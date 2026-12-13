---
kind: bug
status: open
updated: 2026-12-13
priority: P3
challenge: B
scores: 2,1,2,1,1
area: plugin
plan: inference-flow
---

# Detached plugin deliveries and pool waits end at shutdown

## What

Plugin pub-sub and trigger-fact deliveries (the deliver invoker in `packages/server/src/domain/plugin/activation/activate.ts`) and the plugin pool acquires (`packages/server/src/infra/plugin-host/process-runtime.ts`) run under created signals that nothing can abort.

## Why

A shutdown waits for a queued delivery or a pool lease that no cancel reaches, bounded only by the invocation budget.

## Done when

Each site takes the background signal that ends at shutdown, or its comment names the bound that makes a cancel unneeded.

## Evidence

Filled at landing: what ran and where its output is.
