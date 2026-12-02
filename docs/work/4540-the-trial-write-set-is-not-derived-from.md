---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: B
scores: 1,1,1,2,1
area: server
lane: audit2-server
plan: buddy
---

# The trial write set is not derived from the operations' effects

## What

`packages/server/src/infra/plugin-host/bridge-rpc.ts:218` types the trial phase's allowed writes as `Set<PluginBridgeOperation>`, while its sibling set at `:201-206` is derived from each operation's effect. A future non-write operation added to the trial set compiles clean and silently widens what a reads-only run may do.

## Why

The trial phase's whole point is that it permits exactly one write. A set keyed on operation name rather than effect is a grant that widens by accident, and the compiler cannot object.

## Done when

The trial set is typed so only a write operation can enter it (a mapped record over the operation table, or a check that fails `tsc` on a read member), and a case proves a read operation added to it fails to compile or is refused.

## Evidence

Filled at landing: what ran and where its output is.
