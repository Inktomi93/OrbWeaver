---
kind: work
status: doing
updated: 2026-11-29
priority: P3
challenge: C
area: contracts
lane: wt/agent-a63175dc57820d914
plan: unwired-code
---

# Cross-domain op params live with their op type

## What

ListRulesParams, DeleteRuleParams (packages/contracts/src/automation/index.ts), AddCharacterToChatParams and ChatScopedParams (packages/contracts/src/chat/seat-ops.ts, owner-ops.ts) sit in contracts while only their owning domain reads them.

## Why

A shape crosses a boundary only when two packages read it; otherwise its home is the domain contract.

## Done when

Each type moves to its owning domain's contract/params.ts, or a ledger row records why an injected op's params stay in contracts and the shapes scan credits it.

## Evidence

Filled at landing: what ran and where its output is.
