---
kind: work
status: open
updated: 2026-12-07
priority: P2
challenge: A
scores: 2,2,2,2,2
area: inference
plan: custom-endpoints
---

# Same-role merging has one implementation that SHAPE and the inference floor step both call

## What

SHAPE (`packages/server/src/domain/chat/assembly/role-squash.ts`, `squashSameRole` and `squashRuns`, plus `deliverSystemRows`) and the inference floor step (`packages/inference/src/plan/role-floor.ts`) hold two implementations of one merge-and-fold rule. A parity test keeps them equal.

The boundary stays as `docs/law/inference-model-facts-detail.md` ("What is inference, and what is not") rules it:

- **Turns as content** are the chat domain's. Inference receives an assembled history and never builds one.
- **Turns as capability** are inference's: what the route accepts, and how each part is spelled.
- **The preset axis** is a product posture, and a route never chooses which posture to want.

So nothing moves:

- SHAPE keeps the user's arrangement: names, injections at any depth and order, scoping, nudges, the new-chat marker, stable rows, the preset knob above the floor, and the squash-system-notes switch.
- The floor step enforces only the route's floor.

What changes is that both call one pure merge-and-fold function, in a home below both packages (contracts, beside `roleLevelFor`), with one separator constant.

- SHAPE calls it with the level its posture asks for.
- Inference calls it with the floor.
- Rows carry only opaque marks the function reads: whether a row is stored (for cache stability) and its source index (for SHAPE's trace and the preview). Inference never learns what an injection, a character or a persona is.

Owner (deja:61275a0a-0c69-4e70-a7df-96caa953232b): "how much of shape should move into inference if any", "a preset can add things of any of the three roles at any depth and order", and "there are things inference must not know about".

## Why

SHAPE and the floor step now hold two implementations of one rule, kept equal by a parity test. One home removes the drift, and gives the chat room, buddy, RPG and side generation the same merge.

## Done when

- `squashSameRole` and `deliverSystemRows` each have one implementation, and SHAPE and the floor step both call it. Planting a second implementation fails a test.
- The inference package imports no chat, character or persona concept. Its row type carries only the stored mark and the source index.
- A case table drives `chat.send` with a preset that injects system, user and assistant rows at depths 0, 1 and N, including two at the same depth. It covers strict, slotted, merge and none floors. Each case shows that injection order holds, that no injection carries a player's name, that a stored row keeps its bytes, and that the preview names each row's sources.
- RPG on a strict floor: a folded turn with terminal tools keeps every tool row and tool-call part separate, and a cheap round sends as before.
- A strict structured side generation keeps its vehicle.

## Evidence

Filled at landing: what ran and where its output is.
