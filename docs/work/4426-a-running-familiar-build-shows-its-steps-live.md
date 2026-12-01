---
kind: bug
status: open
updated: 2026-12-01
priority: P1
challenge: B
scores: 2,2,1,2,1
area: buddy
plan: buddy
---

# A running familiar build shows its steps live in the Den

## What

On the owner's install (v0.7.1) a first build showed only "Your familiar is working" and then every file, log line and the result appeared at once. `use-buddy-build-stream.ts` refetches the transcript on each `progress` event of the build's workloads room, so either the build emits no per-step progress on this connection (the Agent SDK route runs its own rounds and may report only at the end) or the Den does not mount the stream for the active build. Find which with the owner's connection kind, and make each step land as it happens.

## Why

A build that looks frozen for minutes and then dumps everything reads as broken, and hides the work that makes the Familiar worth watching.

## Done when

A build on an Agent SDK connection and on a plain chat-completions connection each shows its console lines and file changes step by step while it runs, proved by a CT or live drive that reads the console mid-build.

## Evidence

Filled at landing: what ran and where its output is.
