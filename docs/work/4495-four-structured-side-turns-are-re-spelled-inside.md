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

# Four structured side turns are re-spelled inside the buddy

## What

4489 collapsed the three copies of the tool-registrar wrapper into one (`tool-use/substrate/register-tool.ts`, verbs are thin `AdmittedSet` callers) and recorded the rest: four structured side turns re-spelled inside the buddy rather than called through the shared structured path chat uses. One home for the structured turn — the same request shape, the same refusal handling — with the buddy's difference being the prompt and the schema it passes, not a second copy of the call.

## Why

4489 removed the wrapper copies; the side turns that call them are the same defect one layer down, and a second structured turn is where a provider quirk (a refused schema, a dropped knob) goes unhandled.

## Done when

The four side turns call one shared structured-turn door; their prompts and schemas stay in the buddy domain; the shared door's tests cover the refusal and the dropped-knob path once, and the buddy's four callers have no copy of it.

## Evidence

Filled at landing: what ran and where its output is.
