---
kind: tooling
status: doing
updated: 2026-12-14
priority: P2
challenge: B
scores: 2,1,1,1,1
area: tooling
lane: wt/agent-a0a92e1632dc819a9
plan: package-and-domain-layering
---

# Every test file reaches the testkit door its kind requires

## What

Owner asked whether required rules can hold the testkit and the composition root (deja:97933d8c-900f-4f62-977c-25fff656bf66). Add the `required` rules `tests-node-run-through-testkit` (suffixes from `TEST_KIND_DEFINITIONS`), `tests-ct-mount-through-testkit`, `tests-server-int-through-composed-root` (reachable, outside `persistence/`) and `tests-story-mounts-through-testkit` (Spine-Testing). The story rule has one site: `tests/client/features/app-shell/surfaces/_ramp-badge-stories.tsx` mounts no testkit provider. These pair with the `tests-*-front-doors-only` forbidden rules.

## Why

The forbidden rules prove a test reaches nothing else; a required rule proves it reaches the kit.

## Done when

The required rules are in `.dependency-cruiser.ts`, on at zero, and refuse a planted test file with no kit import.

## Evidence

Filled at landing: what ran and where its output is.
