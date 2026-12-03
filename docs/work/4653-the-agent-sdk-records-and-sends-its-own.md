---
kind: bug
status: open
updated: 2026-12-03
priority: P2
challenge: A
scores: 2,2,2,2,1
area: inference
plan: model-facts
---

# The Agent SDK records and sends its own window and output cap, not the resolved capability

## What

`packages/inference/src/backends/agent-sdk/runner.ts:981-982` sets the turn's `contextWindow` and `maxOutputTokens` from `ctx.configuredMaxContextTokens ?? modelUsage.contextWindow` and the output twin — the runtime's own numbers — while the fit that decides how much history to send reads the resolved capability. The two can disagree, so a subscription turn can be fitted against one window and recorded against another.

## Why

The window is the number that decides what is sent and what the ledger records. Two sources for it means a turn can be refused as too long for a window the capability does not state, or recorded with a window the fit never used — and the explainer then has no true answer.

## Done when

The Agent SDK records and enforces the resolved capability's window and cap (taking the runtime figure only as a stated source when the capability is silent), and a case pins a turn where the two differ so the chosen number is visible on both the request and the record.

## Evidence

Filled at landing: what ran and where its output is.
