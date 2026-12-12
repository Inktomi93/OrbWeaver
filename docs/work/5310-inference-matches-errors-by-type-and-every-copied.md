---
kind: tooling
status: doing
updated: 2026-12-12
priority: P2
challenge: B
scores: 2,1,1,2,2
area: inference
lane: wt/agent-ae6fc1a7bcee8592a
plan: typed-enforcers
---

# Inference matches errors by type and every copied vendor literal is pinned to the installed package

## What

Add a sibling of `orb/no-role-comparison` and `orb/no-route-identity-branch` that refuses comparing an error's `name` to a string literal in `packages/inference` and `packages/server`, steering to the SDK's `isInstance` guards. Add one conformance suite that checks every vendor or SDK literal inference copies (stream frame and item tables, warning feature strings, SDK event lists, the agent runtime's tool denylist, SDK versions in prose) against the installed package, so a dependency bump goes red instead of drifting. Sites are in bundles 5301, 5303, 5306 and 5307.

## Why

Hand copies of a vendor's vocabulary only agree with it until the next upgrade, and nothing today notices.

## Done when

The rule has a red case and runs at zero, the conformance suite fails on a planted mismatch, and each copied literal is either derived from the package or pinned by the suite.

## Evidence

Filled at landing: what ran and where its output is.
