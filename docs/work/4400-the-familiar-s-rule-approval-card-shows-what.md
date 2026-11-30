---
kind: bug
status: open
updated: 2026-11-30
priority: P1
challenge: C
area: buddy
plan: buddy
---

# The familiar's rule approval card shows what the rule actually does

## What

The rule proposal card shows the familiar's own `description` verbatim (`ruleGloss`, `packages/client/src/lib/rule-labels.ts:157`) and never lists the rule's trigger or actions, and applying it creates and enables the rule (`buddy-proposal-ops.ts:56-59`). D364 says approval screens render from the change itself, never from the familiar's summary.

## Why

A poisoned page can make a harmless-sounding card switch on a spend or egress rule the user never saw.

## Done when

The rule card renders its trigger, scope and every action from the rule itself, with the familiar's text only beside it as its explanation, and a component case shows a misleading description cannot hide an action.

## Evidence

Filled at landing: what ran and where its output is.
