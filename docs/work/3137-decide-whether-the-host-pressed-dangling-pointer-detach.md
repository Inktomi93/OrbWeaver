---
kind: decision
status: open
updated: 2026-12-12
priority: P3
challenge: S
scores: 2,2,3,1,2
override: S
area: rpg
plan: typed-enforcers
---

# Decide whether the host-pressed dangling-pointer detach claims the room

## What

Split the pointer op so the detach claims by type. `SetRpgPointer` in `packages/contracts/src/chat/rpg-ops.ts` takes `ChatRpgPointer | null` and `createSetRpgPointer` in `packages/server/src/domain/chat/verbs/set-rpg-pointer.ts` picks its licence by that null: a set claims, a detach mints a `ClaimExempt`. Narrow `SetRpgPointer` to a non-null pointer, and add `DetachRpgPointer = (admission: RoomAdmission) => Promise<void>` beside it. The new op spends the admission on `deps.claimChat`, writes the `json_remove` through `commitHostFencedWrite` with the `RoomClaim` it returns, and keeps the background-availability guard and the racing-delete no-op. `createDetachDanglingPointer` in `packages/server/src/domain/rpg/verbs/game/detach-dangling-pointer.ts` already loads `membership` through `ctx.getMembership`, which returns an `admission`; it passes `membership.admission` to the new op, so rpg mints nothing. Wire the op through `packages/server/src/entry/compose/chat.ts`, `packages/server/src/entry/compose/rpg.ts` and the rpg context (`detachPointer` beside `setPointer` in `packages/server/src/domain/rpg/contract/service.ts`). Delete the `mintClaimExempt` row for `setRpgPointer` from `ROOM_TOKEN_MINT_SITES` in `tooling/src/eslint/room-token-mint.ts`, and fix the header of `set-rpg-pointer.ts` and the `SetRpgPointer` doc, which say a null pointer detaches. A detach on an unclaimed husk now claims the room: that is the D166 result for an explicit host write.

Codemod: none. One op split across a few files; hand-edit, and let `tsc` list every caller the narrowed op breaks.

## Why

The exemption has no sentence in the claim-before-write ruling behind it. The security review reads the detach as an explicit host write, which D166 says claims. Typing the detach by the admission also removes the null-selects-licence branch that let a heal skip the claim.

## Done when

The `setRpgPointer` `mintClaimExempt` row is gone from `ROOM_TOKEN_MINT_SITES`; `tsc` refuses a detach call with no `RoomAdmission` and refuses a null pointer on `SetRpgPointer`; a test in `tests/server/domain/rpg/verbs/authority.suite.int.test.ts` (or its sibling) shows a host detach on an unclaimed husk whose game row vanished claims the room, and a member and a non-member still get their refusals; `tests/tooling/eslint-room-token-mint.test.ts` passes with the row removed.

## Evidence

Filled at landing: what ran and where its output is.
