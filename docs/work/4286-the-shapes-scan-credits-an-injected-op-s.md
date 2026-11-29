---
kind: tooling
status: doing
updated: 2026-11-29
priority: P3
challenge: C
area: tooling
lane: wt/agent-a6cdc097c3e7fa7de
plan: unwired-code
---

# The shapes scan credits an injected op's params to its second reader

## What

In `tooling/src/unwired`, treat a params type named by a contracts op that two server domains read as read, per D367, and drop the judged-fields entries `prefixCacheSchemas.format#3` and `generationCapabilitySchema.tools.parallel`, which now have readers.

## Why

D367 rules that contracts is the one home of such ops and params, so reporting them as unread is a false positive; the two judged entries are stale.

## Done when

The four 4222 params no longer report in a whole-tree run, a planted case and a control go red first, and the two judged entries are gone.

## Evidence

Filled at landing: what ran and where its output is.
