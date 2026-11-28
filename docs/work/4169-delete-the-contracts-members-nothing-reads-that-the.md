---
kind: work
status: doing
updated: 2026-11-28
priority: P3
challenge: C
area: contracts
lane: wt/agent-a4e509380a92135ab
plan: unwired-code
---

# Delete the contracts members nothing reads that the unwired judge pass found

## What

- `BoundConnectionView.providerLabel` (packages/contracts/src/inference/owner-ops.ts): the whole GetBoundConnectionOp is unused: the chat runtime contract declares it (server domain/chat/contract/runtime-inference.ts:14) and composes it (entry/compose/chat.ts:175) but nothing calls getBoundConnection (rg: only declarations and the bindings.ts:79 factory); the client providerLabel reads are connectionViewSchema's (contracts inference/connection-view\.ts:8). Delete the op and its view, unless 4099's lane is wiring it
- `embedUsageSchema.responseCache` (packages/contracts/src/providers/index.ts): only a test reads it (tests/server/domain/chat/persistence/continue-cache-economics.suite.int.test.ts:126); embeddings have no response cache surface, and the column-copy ruling (owner) already marked this schema's store copies dead
- `StoreGenerationReceipt.generationVia` (packages/contracts/src/embeddings/card-store.ts): written at server domain/embeddings/indexer/image.ts:58 and verbs/store.ts:102; no reader in either TS language
- `WorkloadRunContext.now` (packages/contracts/src/workloads/execution.ts): written at server domain/workloads/engine/runner.ts:60-61; no workload kind reads ctx.now, each takes its clock from its own deps
- `EmbedMoveRefusal.task` (packages/contracts/src/embeddings/owner-ops.ts): written at server domain/embeddings/verbs/sync-target-generations.ts:105; no reader takes task off the refusal
- `clampActorCardName.truncated` (packages/contracts/src/rpg/actor.ts): the one caller (server domain/rpg/verbs/promote-actor.ts:69) takes value only
- `AssembleContext.speaker.character` (packages/contracts/src/chat/assemble.ts): assembly reads speaker.kind and members only (server domain/chat/assembly/assemble.ts:114,176, macros.ts:48-49); the speaking card is ctx.character
- `AssembleContext.speaker.active` (packages/contracts/src/chat/assemble.ts): written at server domain/chat/assembly/speaker-card.ts:57,97; no reader (assembly reads kind and members)
- `createInviteResultSchema.invite` (packages/contracts/src/chat/roster.ts): the client takes only token (client features/chat/components/invite-dialog.tsx:118) and refetches the list; only tests read invite
- `ExtractionTooLargeError.format` (packages/contracts/src/extraction/index.ts): written at contracts extraction/index.ts:135; the message already carries the format, and no handler reads the member
- `UnclaimedLinkOutcome.userId` (packages/contracts/src/session/index.ts): written at server domain/sessions/verbs/link-external-id.ts:45; the caller branches on outcome only
- `ViolationOrigin.shape` (packages/contracts/src/inference/wire-limits.ts): rides only the whole error object into a pino line (inference contract/errors.ts:138,161); a whole dump is not a read (owner ruling), and the message names the violation
- `RpgBusEvent.*` (packages/contracts/src/rpg/bus.ts): the client bus consumer (client data/bus/use-orb-socket.ts:43) invalidates by event type and chatId; snapshotId, sheetId and journalId reach no reader
- `ParticipantView.joinSeq` (packages/contracts/src/chat/roster.ts): written at server domain/chat/verbs/load-participant-views.ts:90 and participants.ts:240; the client never reads it (rg: no client joinSeq)
- `signupResultSchema.ok` (packages/contracts/src/chat/roster.ts): the client parses the body and takes only chatId (client data/auth-bootstrap.ts:128); the HTTP status already says success, and ok is a constant true no reader branches on
- `WorkloadEventBase.kind` (packages/contracts/src/workloads/events.ts): the client workload stream invalidates by workloadId and type; kind reaches no reader
- `WorkloadSucceededEvent.kind` (packages/contracts/src/workloads/events.ts): as WorkloadEventBase.kind
- `WorkloadEvent.status` (packages/contracts/src/workloads/events.ts): the status event's status reaches no reader; the client refetches the workload row
- `UserBusEvent.*` (packages/contracts/src/user-bus/index.ts): the user bus consumer (client data/bus/use-orb-socket.ts:43, use-user-bus.ts) invalidates by event type; the optional entity ids (characterId, personaId, presetId, bookId, scriptId, tagId, themeId, credentialId, rosterPresetId, sessionId, documentId, pluginId) reach no reader
- `GmSeatHolderKind.enabled` (packages/contracts/src/chat/rpg-ops.ts): owner ruling: RPG has no GM; the agent GM seat variant is never built or read
- `createTagSchema.source` (packages/contracts/src/tag/index.ts): the New label button sends only the name (scout a5b500); the server defaults the source
- `listInboxInputSchema.limit` (packages/contracts/src/notifications/index.ts): the client never sends limit; the router forwards it (server transport/trpc/routers/notifications.ts:62) to a reader that pages with its default

## Why

Each member is written or declared and no production code reads it; the graph row, an ast-grep property-read sweep over ts and tsx and a literal rg found no reader outside tests. A dead member hides the live shape from the next author.

## Done when

Every listed member and its writers are gone; a scoped unwired graph run over the package reports none of the listed keys; the affected suites pass.

## Evidence

Filled at landing: what ran and where its output is.
