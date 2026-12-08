---
kind: tooling
status: doing
updated: 2026-12-08
priority: P3
challenge: C
scores: 1,1,1,1,1
area: tooling
lane: wt/agent-ae325f8b8950396ab
plan: typed-enforcers
---

# The route-identity rule refuses list membership tests on an identity axis, and the Gemma bare-id override has a test

## What

Two gaps the 5074 lane found (`reports/lanes/2026-12-08-5074-route-identity-rule.md`).

- `orb/no-route-identity-branch` passes `LIST.some((x) => x === api)`, a name comparison written as a membership test. Make it refuse a membership test over a literal list on an identity axis.
- No test pins the Google built-in bare-id Gemma override: flipping `bareIds` breaks no suite.

Comparing two values of the same closed axis, such as `row.wire === other.wire`, stays legal. That compares two identities with each other, not an identity with a name.

## Why

A membership test reintroduces exactly the name branch the rule exists to stop. The Gemma override can regress silently.

## Done when

A planted `LIST.some((x) => x === api)` fails the rule's tests. A planted flip of the Gemma `bareIds` row reds a capability case through the production door.

## Evidence

Filled at landing: what ran and where its output is.
