---
kind: work
status: doing
updated: 2026-12-07
priority: P2
challenge: A
scores: 2,1,2,2,2
area: inference
lane: wt/agent-ac576745dfad0f79b
plan: custom-endpoints
---

# A Custom connection states its own turn rules, and they win

## What

Make the turn facts editable on a Custom connection: role-handling floor, mid-conversation system, system rows in history and assistant prefill (the `turns` cells that `packages/client/src/features/credentials/lib/connection-capability-fact-model.ts` lists as `NONE`).

- Unstated cells default to `TURNS_FLOOR` (`packages/contracts/src/inference/capability/generation.ts`).
- A picked server type, or a curated model-family row matching the model id, pre-fills visible values the user can change. It never applies silently, because a proxy may handle a vendor model's turns differently from the vendor's own API.
- The user's stated value wins over every curated row.
- The preset's role-handling knob stays a choice at or above the stated floor.

Owner (deja:61275a0a-0c69-4e70-a7df-96caa953232b): "sonnet 5.5 has mid convo system, in opus 4.5 we only have to merge, in others we have to do strict im just wanting to make sure we let custom be true custom because again we are trying to build for other people not just us".

## Why

An unknown model on a Custom connection is held to the strictest turn rules with no way to loosen them, because the connection editor cannot state turn facts and the preset knob can only raise the floor.

## Done when

A `runChatTurn` case on a Custom connection that states `none` role handling and mid-conversation system delivers a mid-history system row unfolded, proved red on today's floor, and a component case shows a curated pre-fill as an editable value, not a silent fact.

## Evidence

Filled at landing: what ran and where its output is.
