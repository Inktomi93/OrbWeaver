---
kind: work
status: doing
updated: 2026-12-07
priority: P2
challenge: B
scores: 2,1,2,1,2
area: inference
lane: wt/agent-a8ce3964079b2b218
plan: custom-endpoints
---

# Every chat turn meets the model's role floor, whichever domain built its history

## What

The model's turn facts (role floor, mid-conversation system, history system rows) are enforced only by the chat domain's SHAPE (`packages/server/src/domain/chat/assembly/shape.ts`). Buddy, RPG rounds, quiet-generate and side generation hand inference their own histories, and inference trusts them. For example, the buddy loop sends consecutive user rows (`packages/server/src/domain/buddy/substrate/context.ts`). `plan/cache.ts` also recomputes the clamped level on its own.

Split the policy from the guarantee:

- SHAPE keeps the user's arrangement: names, injections, scoping, and the preset knob above the floor.
- Inference owns the floor guarantee. Add one plan step in the compose funnel that makes any history legal for the resolved turn facts: merge adjacent same-role rows, and fold system rows where `SYSTEM_ROW_PLACEMENT` says fold. Each change carries a named warning, and the step does nothing on an already-legal history. The `openai-compat/body.ts` same-role fold becomes this step's wire spelling.
- The clamped level gets one home that SHAPE and the plan both read.

Owner (deja:61275a0a-0c69-4e70-a7df-96caa953232b) asked whether the turn funnel outside inference was the right shape.

## Why

A Custom connection's stated turn rules (5071) must hold for every caller, not only the chat room. A strict server refuses a non-alternating body that a buddy or RPG round can send today.

## Done when

- A buddy-loop turn and an RPG round on a connection with a `strict` floor each send an alternating body with no mid-history system row. Both are proved red first through their own verbs.
- A chat-room turn's body is byte-identical before and after the change.
- The clamped level is computed in one place, and a planted second computation fails a test.

## Evidence

Filled at landing: what ran and where its output is.
