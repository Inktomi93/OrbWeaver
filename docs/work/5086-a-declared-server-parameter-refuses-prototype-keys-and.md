---
kind: bug
status: doing
updated: 2026-12-07
priority: P2
challenge: B
scores: 1,1,2,1,1
area: inference
lane: wt/agent-afadae1b303843d04
plan: custom-endpoints
---

# A declared server parameter refuses prototype keys and names its refusal to the user

## What

- A Custom connection's declared parameter accepts `__proto__`, `constructor` and `prototype` as body keys. The schema passes them, then `deepMergeRequestBody` drops them silently.
  - Export the kit's forbidden-key list.
  - Refuse these keys in the declared-params schema, with a case for each.
- The server's new `declaredParamRefused` connection code has no client copy. Map it in the client's connection error copy table, so a refusal that skips the editor still reads in plain words.

## Why

A prototype key is a known injection shape. Today it is dropped with no word to the user. Found by the 5070 lane.

## Done when

- Each of the three keys is refused at the server, proved red first.
- The client copy table is total over the connection codes, including the new one.

## Evidence

Filled at landing: what ran and where its output is.
