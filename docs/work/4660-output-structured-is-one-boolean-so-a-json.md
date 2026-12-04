---
kind: bug
status: open
updated: 2026-12-04
priority: P2
challenge: A
scores: 2,2,2,2,1
area: inference
plan: model-facts
---

# output.structured is one boolean, so a JSON-object-only route cannot be stated

## What

`packages/contracts/src/inference/capability/generation.ts` models `output.structured` as a boolean, so a route that accepts `json_object` but not a JSON schema is unrepresentable. The DeepSeek row was measured accepting one and refusing the other (the full shapes catalogue records a 200 and a 400) and the row was forced to `structured: false`, losing a capability the endpoint has.

## Why

A boolean cannot say which structured shape a route carries, so the planner either refuses a request the route would accept or sends a schema the route refuses. The structured planner is the one place that must know the difference.

## Done when

The capability states the structured shapes a route carries (schema, json-object, tool-forced, prompted) rather than one boolean; the planner chooses among them and names why a shape is unavailable; DeepSeek's measured row states the shape it has and a case pins the row's true capability. `CapabilityRequirement.structured` and the `missingClauses` clause that reads it move with it, since the task vocabulary is spelled in capability words (`packages/contracts/src/inference/tasks.ts:29` and `capability/reads.ts:324`).

## Evidence

Filled at landing: what ran and where its output is.
