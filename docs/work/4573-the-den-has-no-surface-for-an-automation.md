---
kind: work
status: doing
updated: 2026-12-02
priority: P2
challenge: A
scores: 2,2,2,2,2
area: client
lane: den-fire
plan: buddy
---

# The Den has no surface for an automation a rule fired

## What

A live rule case can prove the host recorded the fire (`listFires`, `origin: buddy`, the action), but there is no Den surface that shows it: the context tabs are the familiar and its memories (`packages/client/src/features/buddy/components/den-context-tabs.tsx:1-2`). So a person cannot see, where the familiar lives, that a rule fired and what it did.

## Why

The trace work (4505) records the fire on the hatch's ring and 4547 proves the host side; without a surface, the one side effect a person cannot infer from the transcript stays invisible where they actually look.

## Done when

The Den shows a fired rule — which rule, what it did, its outcome — from the host's fire record, on the session or familiar it belongs to; a case drives a fire and asserts the row appears with the rule's own name and the action's effect.

## Evidence

Filled at landing: what ran and where its output is.
