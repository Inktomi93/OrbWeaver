---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: B
scores: 1,1,1,2,2
area: server
lane: turn-semantics
plan: buddy
---

# The tool-registrar wrapper has three copies

## What

`register.ts`, `register-plugin-tool.ts` and `register-agent-tool.ts` are three copies of the same tool-registrar wrapper, the third added for the agent partition, and four structured side turns are re-spelled inside the buddy. The partition itself is ruled (D363), so the difference in which tools are admitted is real; the wrapper around it is not. One wrapper taking the admitted set as an argument, with the partition still spelled where it is decided.

## Why

Three copies of a wrapper drift on the one thing they share — how a tool's result is normalised — and the third was added without a shared door.

## Done when

One wrapper registers every partition's tools, the three files are gone or become thin callers naming their admitted set, and the three partitions' tests pass unchanged.

## Evidence

Filled at landing: what ran and where its output is.
