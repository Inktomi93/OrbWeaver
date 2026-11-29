---
kind: work
status: open
updated: 2026-11-29
priority: P3
challenge: C
area: server
plan: buddy
---

# Runtime Node flags review follow-ups: guard before the lifecycle import and the unflagged dev processes

## What

Run the boot guard before the lifecycle graph loads in `packages/server/src/entry/index.ts`, read `process.env.NODE_OPTIONS` there and delete the `LAUNCH_NODE_OPTIONS` export from `packages/server/src/foundation/env/index.ts`; make finding 8 in `docs/law/container-deployment-security.md` also name the dev leader and Vite on `pnpm dev`; add a `docker/README.md` line that a compose `command:` override must keep the flag; check how the agent-sdk native child handles SIGUSR1.

## Why

The guard runs late only because of an import order, which is the sole reason for an extra export; the law and the operator docs miss unflagged processes and the new boot refusal.

## Done when

The guard runs first with no `LAUNCH_NODE_OPTIONS` export and its tests stay green, finding 8 names every unflagged Node process, the docker README states the command rule, and the agent-sdk child's SIGUSR1 behaviour is recorded in D363 with evidence.

## Evidence

Filled at landing: what ran and where its output is.
