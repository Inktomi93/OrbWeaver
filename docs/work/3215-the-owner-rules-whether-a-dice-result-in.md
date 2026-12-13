---
kind: decision
status: open
updated: 2026-12-13
priority: P2
challenge: SSS
scores: 2,3,2,2,1
override: SSS
area: rpg
plan: rpg-correctness
---

# The owner rules whether a dice result in a shared room must prove a server roll

## What

A dice stamp in a player message is authored text; the comment in `packages/server/src/domain/rpg/chat-ops/gather.ts` says it is not proof of a server roll, so a member can type one. Record a ruling on whether a roll must be verifiable in a shared room. If it must, store the roll on the server, have the message refer to it, and render a typed stamp as plain text.

## Why

In a shared room a typed result is indistinguishable from a rolled one, which matters once the model treats the stamp as the outcome.

## Done when

A decision record states whether a roll is verifiable and, if so, a test shows a typed stamp rendering as plain text and a server-rolled one rendering as a roll.

## Evidence

Owner ruling (deja:53a51efa-f1a9-4ba1-b5f4-e18167c87fd4): roll at send. The server rolls when the message is sent and stores the result in the message's variant metadata (no DDL migration). Build it from parts the app already has:

- the `kit/dice` notation parser and bounds;
- a dice block kind in the chat content blocks, beside `choices`, rendered only from the stored record, so a typed or model-written stamp stays plain text, as a typed lie span does;
- CEL for a check's outcome against its target.

The roll uses a secure RNG, not the per-turn deterministic macro PRNG, whose seed inputs the model can see. A regenerate or swipe reuses the stored roll, so a reroll cannot fish for a better number.

Research: `reports/research/dice-verifiability.md`.
