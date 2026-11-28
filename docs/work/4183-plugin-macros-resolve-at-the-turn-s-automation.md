---
kind: bug
status: doing
updated: 2026-11-28
priority: P3
challenge: C
area: plugins
lane: wt/agent-a9f2dcdb9c0293c9e
plan: unwired-code
---

# Plugin macros resolve at the turn's automation depth

## What

ResolvePluginMacrosOp (packages/server/src/domain/chat/contract/context.ts, packages/server/src/domain/plugin/contract/ops.ts) and the plugin prompt transform ops carry no automation depth, so a plugin macro or transform that writes during a rule-driven turn starts its cascade at depth 0; turn.ts builds the turn context at several buildTurnContext sites that would thread it.

## Why

Every plugin op that can raise an event carries the invoking cascade depth, so a rule cannot loop through a macro.

## Done when

The op carries the turn's depth from each buildTurnContext site, a plugin macro's write raises its event at depth plus one, and an int test through a real plugin child stops a macro-driven cascade at the cap.

## Evidence

Filled at landing: what ran and where its output is.
