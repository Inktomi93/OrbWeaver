---
kind: bug
status: open
updated: 2026-12-04
priority: P3
challenge: C
scores: 1,0,0,1,1
area: inference
plan: model-facts
---

# The rebuilt resolve area has no front door, so a sibling imports it by relative path

## What

`packages/inference-next/src/resolve/` has no `index.ts`, and `roles/role-clients.ts` reaches into it by relative path. ADR 0015 wants every non-grouping area reached through its front door. Add the door and repoint the importers. Source: lane report on 4680, 4681, 4690 and 4696.

## Why

An area without a door has no stated public surface, so anything inside it can be reached and nothing tells a reader what is meant to be.

## Done when

`resolve/index.ts` exports what the shell needs, every importer outside the area uses it, and the area classification test still passes.

## Evidence

Filled at landing: what ran and where its output is.
