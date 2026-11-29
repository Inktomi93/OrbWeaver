---
kind: tooling
status: doing
updated: 2026-11-29
priority: P3
challenge: B
area: tooling
lane: wt/agent-acaed63d106bc54a2
plan: unwired-code
---

# The unwired graph follows members a mapped type makes over literal keys

## What

In `tooling/src/unwired/graph/flows.ts` `#memberPairs`, a member pair goes deeper when either member was made by a mapped type over literal keys and declares nothing, so a table handed to a slot typed `Readonly<Record<S, StatusEntry>>` (the status chip badge tables), `Partial<Record>`, `Pick<Record>` or an intersection of `Record`s fills the template, and the reader's reads through the template read the table's members.

## Why

A mapped member over literal keys declares nothing, and the deeper walk went on only for a member declared in the tree, so `STATE_BADGE.label`, `STATE_BADGE.tone` and `VERDICT_BADGE.tone` took no read from the status chip. Generic calls were not the cause: an argument of ours already fills its parameter's instantiated type, and only a library's own bare type parameter escapes.

## Done when

A planted case and a control go red first, the parked red case is restored, and a whole-tree diff is recorded in the item.

## Evidence

Probe matrix over the status chip shape, the same `Record<State, { label, tone, hint }>` table each time, before the fix: a generic argument typed `Record<S, StatusEntry>` read `label` and `tone`; a non-generic `Record<"off" | "on", StatusEntry>` argument and JSX prop read them; a generic or non-generic `Readonly<Record<…>>` argument, JSX prop or plain call read neither. tests/tooling/unwired/graph-mapped-members.int.test.ts holds the cases: `Readonly<Record>` (the parked case), `Partial<Record>`, `Pick<Record>`, a homomorphic mapped type over a `Record`, an intersection of `Record`s, a library slot, and two controls. The homomorphic case over an interface is a guard: its members carry the interface declarations, so it passes on the old source. Scoped `pnpm unwired graph --why` over packages/client/src/components and packages/client/src/features/user-admin: `STATE_BADGE.label`, `STATE_BADGE.tone` and `VERDICT_BADGE.tone` gain a read at packages/client/src/components/status-chip.tsx through the carry from `StatusEntry`. The whole-tree diff is the orchestrator's run.
