---
kind: bug
status: doing
updated: 2026-12-02
priority: P2
challenge: A
scores: 1,2,2,2,2
area: server
lane: engine-audit-fixes
plan: buddy
---

# A reaction call bypasses the side-generation sampling posture

## What

`packages/server/src/domain/buddy/substrate/reactions.ts:130` sends `params: {}`, so `resolveSideGenSampling` never runs for a reaction and `@orb/contracts/preset` has no `buddy_reaction` posture to resolve. Every other side turn resolves its posture; a reaction samples whatever the connection defaults to.

## Why

Reactions are user-visible lines in the familiar's voice; sampling them at an arbitrary default while every sibling has a declared posture makes the voice inconsistent per connection and hides the knob from the preset surface.

## Done when

A `buddy_reaction` posture exists on the preset contract and every reaction resolves through `resolveSideGenSampling`; a case asserts the reaction request carries the posture's sampled values rather than an empty params object.

## Evidence

Filled at landing: what ran and where its output is.
