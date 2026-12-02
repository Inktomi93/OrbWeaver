---
kind: decision
status: open
updated: 2026-12-02
priority: P3
challenge: C
scores: 1,1,1,1,0
area: server
plan: buddy
---

# Should a familiar's build be able to fire an automation?

## What

4482 asked for a fire→step join on the build's trace ring and was refuted: a build step cannot fire a rule today. The trigger vocabulary is closed (`packages/contracts/src/automation/index.ts:45-80`) — four domain events from character/assets/persona/world-info, and chat events that need a room with a chatId. A build has `chatId: null`, its tools are `bash`/`write`/`edit`/`ask_user` confined to the buddy workspace (`packages/contracts/src/buddy/index.ts:507`), and its `run` reaches only a reads-only trial run.

So the question is not how to join the two, but whether the familiar's builds should ever cause them. If the answer is yes, the capability names the action (a build that writes a canon row, or a buddy bus event added to the trigger tuples) and the step ref is part of it — the fire then carries the workload and step, the ring records it, and `__orb.buddy(id)` returns it in order.

## Why

A build that silently changed a character or a world book would be the one side effect a person cannot infer from the transcript, which is exactly what 4482 wanted to make legible. But a join with no producer is dead surface, and the repo's posture flags that rather than ships it.

## Done when

The owner rules yes or no. If yes, a capability item names the build action that may fire a rule (or the new buddy trigger event), and the fire's workload/step ref lands with it and is proven by a real build driving that action through to a ring record. If no, the ruling is recorded and 4482's refutation stands as the answer.

## Evidence

Filled at landing: what ran and where its output is.
