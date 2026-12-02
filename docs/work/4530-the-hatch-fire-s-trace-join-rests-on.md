---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: B
scores: 1,1,1,2,1
area: server
lane: server-p3
plan: buddy
---

# The hatch fire's trace join rests on an unstated ordering, not a barrier

## What

4505 writes the hatch's automation fire to its trace at all three fire terminals, and the join lands because the dispatch's rule load sits between the `asset.created` emit and the owner lookup that records it. Nothing states that ordering, and nothing holds it: a future change that shortens the path would lose a record rather than corrupt a fire.

## Why

A record that depends on an accident of call order is a record that disappears in a refactor, silently, and the loss shows up only when someone tries to explain why a hatch changed a rule's target.

## Done when

Either the ordering is stated where the emit and the record sit (a comment naming the dependency and what would break it), or the record is written without depending on the load's position; a case shortens the path to the minimum and asserts the record still lands.

## Evidence

Filled at landing: what ran and where its output is.
