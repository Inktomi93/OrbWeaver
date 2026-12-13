---
kind: work
status: open
updated: 2026-12-13
priority: P3
challenge: C
scores: 1,0,1,1,0
area: chat
plan: inference-flow
---

# A chat turn whose plugin tools are withheld raises only the withheld notice

## What

Forcing `unsupported: true` in the tools notice logic of `packages/server/src/domain/chat/engine/pipeline.ts` survives the chat and turn-route suites, more than a thousand tests. No case covers plugin tools withheld on a chat turn, or a wrong `tools_unsupported` notice firing beside the right one. Found by the code review of the cb-inference guard (F3).

## Why

A wrong or doubled tools notice would ship with green tests.

## Done when

A chat turn with plugin tools on a row that withholds them raises exactly one `tools_withheld_by_route` notice and no `tools_unsupported`, and the forced mutant turns the case red.

## Evidence

Filled at landing: what ran and where its output is.
