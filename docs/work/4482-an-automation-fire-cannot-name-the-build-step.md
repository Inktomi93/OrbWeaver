---
kind: work
status: doing
updated: 2026-12-02
priority: P2
challenge: A
scores: 2,2,2,2,3
area: server
lane: automation-join
plan: buddy
---

# An automation fire cannot name the build step that triggered it

## What

4464 put the build's guest refusals and its step frames on the trace ring, but the automation half was declined with a reason worth recording: no trigger tuple (`packages/contracts/src/automation`), no bus event (`packages/contracts/src/events`), and no `automation_fires` row carries a workload or a step, and `handle-event.ts` takes a bus event only. So when a build's turn fires an automation, the trace cannot join the fire to the step that caused it — which is exactly the join a person debugging a build needs when the familiar's rule does something surprising. Give the fire a workload/step ref (the trigger payload is the honest place: the bus event already travels with the turn) and record it on the ring as the automation record 4464's ring shape expects, named by depth and stop reason. Changing the automation owner's payload is expected here — that is the item, not a shortcut — so change the payload and its producer together and say in the report what else reads it.

## Why

The bridge's whole value is one read explaining a build; an automation firing mid-build is the one side effect a person cannot infer from the transcript, and today the fire and the step cannot be joined at all.

## Done when

A fire carries the workload and step that triggered it, appears on the build's trace ring as one record named by its depth and stop reason, and `__orb.buddy(id)` returns it in order with the loop's records; a test drives a build whose turn fires an automation and asserts the join, and every other reader of the trigger payload keeps compiling with the new field.

## Evidence

REFUTED by the tree, with the sites named. No build step can fire an automation, so there is no fire→step join to make.

The trigger vocabulary is closed: `DOMAIN_TRIGGER_TYPES` is exactly four (`packages/contracts/src/automation/index.ts:74-80` — character.updated, asset.created, persona.updated, world-info.updated) and every chat trigger needs a room and a chatId (`:45-64`). A build has `chatId: null`, and its tools are `["bash", "write", "edit", "ask_user"]` (`packages/contracts/src/buddy/index.ts:507`) confined to the buddy workspace; `run` reaches only a reads-only trial run. So the four domain events are unreachable from a build step, and no chat event exists for it.

The proposed seam was therefore dead surface: a `buddyStep` on the trigger payload that nothing sets, plus a test that emits the event by hand to prove a join no producer reaches. Declined rather than shipped (no phantom edge cases; `pnpm unwired` would flag the member).

Replaced by the capability question minted alongside: what would have to exist is a build action that writes a character/asset/persona/world-info row, or a buddy bus event added to the trigger tuples — and the step ref travels with that capability, not ahead of it.
