---
kind: work
status: open
updated: 2026-12-01
priority: P3
challenge: S
scores: 2,2,3,1,2
override: S
area: plugins
plan: unwired-code
---

# The plugin broker's command union pairs each operation with its value

## What

Make `parseParentCommand` check each operation's value, keep the operation and value paired through broker-entry's relay, and narrow by operation in worker-runtime instead of casting.

## Why

Two sites rebuild the command frame field by field, so the correlated `PluginCommandValues` type cannot hold without runtime changes on plugin IPC.

## Done when

The worker has no cast left on a command value, the plugin-host suites pass, and `security-builder` reviews the change.

## Evidence

Filled at landing: what ran and where its output is.
