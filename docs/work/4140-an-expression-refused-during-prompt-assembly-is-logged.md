---
kind: work
status: doing
updated: 2026-11-28
priority: P3
challenge: C
area: chat
lane: wt/agent-aae46f2e4bc7af8f2
plan: unwired-code
---

# An expression refused during prompt assembly is logged once per assembly

## What

Prompt assembly passes no diagnostics sink (packages/server/src/domain/chat/assembly/macros.ts:77-140), so pushExprError drops a cel_cost_exceeded or invalid-pattern refusal and the macro renders empty with no log or notice.

## Why

A card that trips the CEL budget fails silently, so neither the owner nor the log can say why its text vanished.

## Done when

Assembly logs one line per assembly naming the card and the refusal code, never the expression text, and a test asserts the line for a card that trips the budget.

## Evidence

Filled at landing: what ran and where its output is.
