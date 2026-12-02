---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: A
scores: 3,1,2,1,2
area: server
lane: server-p3
plan: buddy
---

# Runtime Node flags review follow-ups: the health probe, a saved NODE_OPTIONS and a forged unprotected frame

## What

From the security review of the runtime-flag batch: the Docker HEALTHCHECK `node -e` runs without `--disable-sigusr1` and the container security law does not name it; `launchNodeOptions()` reads `NODE_OPTIONS` at each call instead of saving it at launch; the workbench frame corpus has no forged `unprotected` frame row; Tier-2 law does not name `foundation/env/launch/`.

## Why

Each is a small gap beside a boundary the batch closed; the review report in the cb-harden worktree holds the evidence.

## Done when

The health probe carries the flag with a server-entry case or the law names it, `NODE_OPTIONS` is read once at module load with a test, the frame corpus has the forged `unprotected` row, and Tier-2 names the launch reader.

## Evidence

Filled at landing: what ran and where its output is.
