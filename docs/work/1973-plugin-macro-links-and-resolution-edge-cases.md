---
kind: work
status: doing
updated: 2026-11-29
priority: P3
challenge: C
area: client
lane: wt/agent-a475cc31a5b2a225e
plan: unwired-code
---

# Plugin macro links and resolution edge cases

## What

A never-settling macro delays its own plugin's sibling macros. The alias, automation and turn-macro parts are split into their own items.

## Why

Each is a small gap in the macro work that the first pass left outside its scope.

## Done when

A stalled macro leaves its siblings on time.

## Evidence

Met in `packages/server/src/domain/plugin/substrate/plugin-macros.ts`, which gives each macro its share of the deadline; found by the uw-client lane.
