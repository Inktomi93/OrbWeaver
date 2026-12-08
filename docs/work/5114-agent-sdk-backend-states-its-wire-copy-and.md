---
kind: work
status: open
updated: 2026-12-08
priority: P3
challenge: C
scores: 1,1,1,0,0
area: inference
plan: model-facts
---

# Agent-sdk backend states its wire, copy and session keys once and records an unknown key source as absent

## What

- `packages/inference/src/backends/agent-sdk/log.ts:21` `WIRE`: use `AGENT_SDK_WIRE` (`index.ts:22`) or `satisfies Wire`.
- `packages/inference/src/backends/agent-sdk/runner.ts:279` and `turn-stream.ts:74`: move `"agent-sdk: the turn was cancelled"` into `turn-failure-copy.ts` and import it at both.
- `packages/inference/src/backends/agent-sdk/catalog.ts:141` `probeAccountInfo`: remove the `typeof query.accountInfo` guard; the installed SDK declares `accountInfo()` on `Query`.
- `packages/inference/src/backends/agent-sdk/catalog.ts:112` `reduceVerifyStream`: record a missing init frame's key source as absent instead of the string `"unknown"`, through the verify result's type.
- `packages/inference/src/backends/agent-sdk/session/store.ts:170,174,183,228,255`: build the chat-and-connection map key in one helper.
- The seed's run helpers in `session/frames.ts` belong to 5107, which deletes them. Do not add a local run helper here.

## Why

A wire id, a copy line and a map key spelled per site drift apart silently; the dead guard hides the SDK contract; an invented key source reads as a real report.

## Done when

`rg` finds one spelling of the cancelled message and of the session key template; `catalog.ts` has no `typeof query.accountInfo`; a verify run with no init frame shows no key source rather than `unknown`.

## Evidence

Filled at landing: what ran and where its output is.
