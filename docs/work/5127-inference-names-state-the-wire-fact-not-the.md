---
kind: work
status: open
updated: 2026-12-08
priority: P3
challenge: C
scores: 1,0,0,0,2
area: inference
plan: model-facts
---

# Inference names state the wire fact, not the chat room

## What

- `packages/inference/src/contract/roles.ts:95-97,104-106,140-141`, `packages/inference/src/contract/chat.ts:585,614,680`, `packages/inference/src/plan/sampling.ts:259`, `packages/inference/src/roles/side-gen.ts:52`, `packages/inference/src/roles/chat-request.ts:61`, `packages/inference/src/roles/role-clients.ts:109,121`, `packages/inference/src/backends/agent-sdk/turn-input.ts:350`, `packages/inference/src/backends/openai-compat/chat.ts:300`, `packages/inference/src/backends/wire/chat-request-witness.ts` `speakerNames`: rename to the fact inference reads, the words a slop list leaves alone. Reword the docs that name the room's characters and user, and rename the server callers in the same change.
- `packages/inference/src/backends/language-model/contract.ts` `WirePlan.names` and `packages/inference/src/contract/chat.ts:87`: replace "the view-builder stamped", which names nothing in the tree, with the row's wire `name` field and the producer that sets it.

## Why

The inference law gives chat the history's content and speaker names, and inference reads only what the route carries. A rename that removes chat vocabulary keeps that boundary readable. A doc that names a nonexistent producer is a wrong comment.

## Done when

No inference identifier or doc says speaker, room or character for the protected-word list. The two `names` docs name a real producer.

## Evidence

Filled at landing: what ran and where its output is.
