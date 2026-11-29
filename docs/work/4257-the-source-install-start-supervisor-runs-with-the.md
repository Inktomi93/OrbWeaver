---
kind: work
status: open
updated: 2026-11-29
priority: P3
challenge: C
area: server
plan: buddy
---

# The source-install start supervisor runs with the app's runtime Node flags

## What

Run the `pnpm start` supervisor process with the runtime Node flags from their one home (built under 4255), so a sandboxed child cannot open the supervisor's inspector; update finding 4 in `docs/law/container-deployment-security.md`.

## Why

On source installs the supervisor in front of the app runs without `--disable-sigusr1`, so a sandbox escape could open its inspector; pnpm itself stays open and the law says so.

## Done when

A test shows a `--permission` sender cannot open the supervisor's inspector by SIGUSR1 or `_debugProcess`, red when the supervisor drops the flags, and finding 4 names only pnpm itself as open.

## Evidence

Filled at landing: what ran and where its output is.
