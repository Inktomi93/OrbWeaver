---
kind: bug
status: open
updated: 2026-12-12
priority: P3
challenge: SSS
scores: 2,3,3,1,1
override: SSS
area: chat
plan: typed-enforcers
---

# A nominee can accept a host handoff after the nominating host left

## What

Make the pending handoff one typed state and make the accept prove the outgoing host. (1) In the chat domain's `contract/`, add `PendingHandoff`: `{ kind: 'none' }` or `{ kind: 'nominated'; nomineeUserId: UserId; offer: HandoffOffer }`. `loadPendingHandoff` in `packages/server/src/domain/chat/persistence/queries.ts` returns it, replacing the nullable id plus a defaulted offer; the two columns `pendingHostUserId` and `pendingHandoffOffer` in `packages/db/src/schema/chat.ts` stay, and no migration is needed. (2) `createSelfLeave` in `packages/server/src/domain/chat/verbs/participants.ts` clears both columns in the batch that stamps the host's leave and archives the room, through one `clearPendingHostStatement` beside `setPendingHostStatement` in `packages/server/src/domain/chat/persistence/participant.ts`. A member who leaves clears nothing. (3) `requireHandoffAcceptance` in `packages/server/src/domain/chat/guard.ts` returns, on its `pending` variant of `HandoffAcceptance` (`packages/server/src/domain/chat/contract/handoff-barrier.ts`), the outgoing host as a `ConsentingHostId` read through `hostConsentOf` in `packages/server/src/domain/chat/substrate/participants-humans.ts`. A `hostless` or `withheld` answer refuses with a new `CHAT_OP_CODES` code, so a disabled host stands as a departed one (Spine-Identity-and-Auth §2c) and a nomination left by any other absence also refuses. (4) `createAcceptHostHandoff` passes that host on: `oldHostUserId` becomes a required `ConsentingHostId` in `resolveHandoffCopyPlan`, `commitHandoffSwap`, the rpg `handoffHealStatements` call and the previous-host notification, which deletes their `null` branches and the comment that a host who left after nominating takes their books too. The `resume` variant, an accepted handoff finishing, is unchanged. No column for the nominating host is needed: only the host nominates and the swap clears the nomination, so the present host is the nominating host while a nomination exists.

Open point: Minor, with a default. A `handoff-nominated` inbox row for a cleared nomination stays in the nominee's inbox. Default: its accept refuses with the new code and the client shows that refusal; no retraction. Confirm in code whether any path other than self-leave removes a host (the item left kick and account disable unverified); the accept-time proof covers leave, disable and deletion either way.

Codemod: none. One state shape and its few readers; hand-edit, and let `tsc` list every reader of the removed nullable pair.

## Why

A nomination is the host's offer. Once the host has left or stands as departed, the accept would move authority and copies of their cards without them. Typing the state and requiring the host's presence removes the null-host path from the swap instead of testing for it.

## Done when

A test shows a nominee refused after the host self-left (the nomination is cleared and `getChat` shows `pendingHostUserId` null), refused after the host's account is disabled, and accepted while the host is present, with the existing handoff suites (`tests/server/domain/chat/verbs/handoff-settlement.fixtures.ts` and its suites) still green. A `.test-d.ts` in the style of `tests/server/domain/chat/substrate/participants-humans.test-d.ts` shows the `pending` acceptance carries a `ConsentingHostId` and the copy plan and swap refuse a `null` old host. No `UserId | null` old-host parameter remains in the handoff verbs.

## Evidence

Filled at landing: what ran and where its output is.
