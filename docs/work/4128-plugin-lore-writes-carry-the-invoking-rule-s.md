---
kind: bug
status: open
updated: 2026-11-28
priority: P3
challenge: B
area: automation
plan: unwired-code
---

# Plugin lore writes carry the invoking rule's automation depth

## What

After 4113, rule-driven writes stamp the rule's depth plus one, but domain/plugin/substrate/bridge.ts does not carry the invocation's depth, so a plugin's lore write enters automation at depth 0.

## Why

A plugin rule that writes lore can re-trigger itself as if a person acted, which is the loop the depth cap exists to stop.

## Done when

A plugin lore write made during a rule's invocation carries that rule's depth plus one, and an int test shows a plugin-driven wiEntryAttached rule does not re-fire past the cap.

## Evidence

Filled at landing: what ran and where its output is.
