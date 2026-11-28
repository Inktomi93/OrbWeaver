---
kind: bug
status: doing
updated: 2026-11-28
priority: P3
challenge: A
area: plugins
lane: wt/agent-a91583c908be328c9
plan: unwired-code
---

# A stalled plugin macro does not delay its plugin's other macros

## What

The plugin host serializes invocations per plugin and ignores the abort signal (packages/server/src/infra/plugin-host/port.ts), so a plugin macro that never settles holds its sibling macros past the 1 s macro deadline until the settlement deadline.

## Why

One slow plugin macro stalls every other macro from the same plugin in a turn's prompt.

## Done when

A macro past its deadline ends its in-flight invocation in the host, or its siblings run without waiting on it, and an int test through a real plugin child shows the siblings resolve on time while the stalled one reports its deadline; security-builder owns it because the change is inside the plugin host.

## Evidence

Filled at landing: what ran and where its output is.
