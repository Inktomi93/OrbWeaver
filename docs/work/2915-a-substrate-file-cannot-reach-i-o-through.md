---
kind: tooling
status: open
updated: 2026-12-01
priority: P3
challenge: A
scores: 3,2,1,1,2
area: server
plan: checked-law
---

# A substrate file cannot reach I/O through its own engine or service

## What

The policy `domain-substrate-no-io` refuses a direct runtime import of the database, a persistence module or infra from `substrate/`. A substrate file that imports its domain's `engine/` or `service.ts` still reaches the database through it. Automation's run-now mediator and chat's assembly-access and turn-access mediators in `substrate/` did this; their logic now sits in `packages/server/src/domain/automation/engine/run-now.ts` and the op bundles `packages/server/src/domain/chat/context.ts` builds.

## Why

Core-0 §4 states substrate is pure. An indirect route makes the new policy pass while the folder still performs I/O.

## Done when

The policy refuses a substrate import of its domain's engine and service, the files above have a home that fits, and `pnpm depcruise` reports no violation.

## Evidence

Filled at landing: what ran and where its output is.
