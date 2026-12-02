---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: S
scores: 3,2,3,3,1
area: server
lane: server-p3
plan: buddy
---

# The app's runtime Node flags have one home that every start path reads

## What

Put the app's runtime Node flags, including `--disable-sigusr1`, in one code home that the Docker entry, the native Windows and macOS launchers, the source `pnpm start` and the dev stack all read, and remove the release image's own `NODE_OPTIONS` copy.

## Why

A sandboxed child under `--permission` can force the app process to open its V8 inspector through SIGUSR1 or `process._debugProcess`; today only the Docker image disables it, and the product ships bare metal on Windows, macOS and Linux too (owner).

## Done when

CI on Linux, Windows and macOS boots the app and shows a `--permission` child cannot open the app's inspector by `process.kill(ppid, "SIGUSR1")` or `process._debugProcess(ppid)`; if Windows' path stays open, D363 records the residual with evidence or the fix that closes it.

## Evidence

Filled at landing: what ran and where its output is.
