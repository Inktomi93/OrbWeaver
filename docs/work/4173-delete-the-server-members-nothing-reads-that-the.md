---
kind: work
status: doing
updated: 2026-11-28
priority: P3
challenge: C
area: server
lane: wt/agent-a4e509380a92135ab
plan: unwired-code
---

# Delete the server members nothing reads that the unwired judge pass found

## What

- `PutResult.size` (packages/server/src/infra/storage/contract.ts): written at server infra/storage/cas.ts:207,215; every put caller takes hash only
- `*` (packages/server/src/domain/assets/contract/errors.ts): domain error identity members (assetId, galleryItemId) no handler reads; the transport maps by class and message
- `AutomationOps.summarizeQuiet.chatId` (packages/server/src/domain/automation/contract/ops.ts): both callers pass it (server `automation/engine/analysis-arm.ts`:485, `arm-executors.ts`:445) and the op's implementation never reads it
- `*` (packages/server/src/domain/automation/contract/errors.ts): domain error identity members (ruleId, suggestionId, chatId) no handler reads; the transport maps by class and message
- `AutomationRuntimeDeps.postNarratorMessage.*` (packages/server/src/domain/automation/contract/runtime-ops.ts): the automation variant awaits the narrator post and ignores the ids it returns
- `*` (packages/server/src/domain/character/contract/errors.ts): domain error identity members no handler reads
- `ResolveForeignInputsOp.model` (packages/server/src/domain/chat/contract/foreign.ts): the edit verbs pass it (server chat/verbs/edit.ts:300,473) and the composed resolver never reads it
- `CompactResult.compactedAtSeq` (packages/server/src/domain/chat/contract/results.ts): written at server chat/verbs/compaction.ts:148,155; the compact procedure's callers read updated and summary only
- `PostNarratorMessageOptions.rpgRestoreStatement.variantId` (packages/server/src/domain/chat/contract/context.ts): passed at server chat/verbs/post-narrator-message.ts:131; the RPG restore statement keys on messageId only
- `PostNarratorMessage.*` (packages/server/src/domain/chat/contract/context.ts): written at server chat/verbs/post-narrator-message.ts:139; production callers ignore the returned ids (only tests read messageId)
- `ChatServiceDeps.resolveConnection.chatId` (packages/server/src/domain/chat/contract/context.ts): passed at server chat/verbs/compaction.ts:252 and read.ts:494; the composed resolver resolves by funder and never reads chatId
- `ChatServiceDeps.checkSendAvailability.chatId` (packages/server/src/domain/chat/contract/context.ts): passed at server chat/verbs/read.ts:903,1679; the composed availability check never reads chatId
- `GenerationSupersededError.ownerId` (packages/server/src/primitives/embedding-generation/settle.ts): written at server primitives/embedding-generation/settle.ts:15; the catch checks the class only
- `loadNewestSelectedSlot.kind` (packages/server/src/domain/chat/persistence/reactions.ts): the reaction caller reads messageId, variantId and content, not kind
- `listAttributionReactions.*` (packages/server/src/domain/chat/persistence/reactions.ts): the attribution list's messageSeq, variantId, createdAt and createdAtId reach no reader; the stats fold reads emoji and the actor
- `ChatConnectionOps.getBoundConnection` (packages/server/src/domain/chat/contract/runtime-inference.ts): the op nothing calls (see BoundConnectionView\.providerLabel); delete with GetBoundConnectionOp unless 4099 wires it
- `redeemInviteAtomic.*` (packages/server/src/domain/chat/persistence/invites.ts): the redeem verb takes chatId and ignores inviteId and the participant row it returns
- `acceptInviteByIdAtomic.*` (packages/server/src/domain/chat/persistence/invites.ts): the accept verb takes chatId and ignores inviteId and the participant row
- `FindCompileVerdict.cpuMs` (packages/server/src/primitives/regex/compile-probe.ts): the probe reads cpuMs off its parsed child answer (compile-probe.ts:111), but no caller reads the verdict's cpuMs; only tests do
- `seedJoinGreeting.characterId` (packages/server/src/domain/chat/verbs/participants.ts): passed into savePass (server chat/verbs/participants.ts:684); the save pass reads characterName and text only
- `lastSpeakerRef.authorUserId` (packages/server/src/domain/chat/verbs/turn.ts): the speaker ref reads characterId only (server chat/verbs/turn.ts:438)
- `ConnectionService.getBoundConnection` (packages/server/src/domain/connection/contract/service.ts): nothing calls it (see BoundConnectionView\.providerLabel)
- `*` (packages/server/src/domain/databank/contract/service.ts): the enqueue ops return workloadId (server entry/compose/databank.ts:132,142) and the databank verbs ignore it
- `*` (packages/server/src/domain/databank/contract/errors.ts): domain error identity members no handler reads
- `createReindex.workloadId` (packages/server/src/domain/databank/verbs/reindex.ts): the reindex router returns it and the client ignores it
- `ImageryContext.captionImage.mime` (packages/server/src/domain/imagery/contract/service.ts): passed at server imagery/verbs/caption-avatar.ts:28; the composed caption call sniffs the bytes and never reads mime
- `*` (packages/server/src/domain/persona/contract/errors.ts): domain error identity members no handler reads
- `CrashPolicy.recordCrash.*` (packages/server/src/domain/plugin/contract/service.ts): both callers await recordCrash and ignore disabled and count (server plugin/activation/activate.ts:272, verbs/report-ui-crash.ts:48)
- `createCrashPolicy.*` (packages/server/src/domain/plugin/activation/crash-policy.ts): the implementation's return twin of CrashPolicy.recordCrash
- `HostVersionUnservedError.*` (packages/server/src/domain/plugin/contract/errors.ts): domain error identity members no handler reads; the message carries them
- `*` (packages/server/src/domain/regex/contract/errors.ts): domain error identity members no handler reads
- `*` (packages/server/src/domain/roster-preset/contract/errors.ts): domain error identity members no handler reads
- `RpgPostNarratorMessage.*` (packages/server/src/domain/rpg/contract/service.ts): the snapshot statement keys on messageId and the RPG caller ignores the returned ids (twin of PostNarratorMessage)
- `*` (packages/server/src/domain/world-info/contract/errors.ts): domain error identity members no handler reads
- `ImportCharacterResult.importHash` (packages/server/src/domain/import/contract/results.ts): written at server import/verbs/import-character.ts:264,290; no production caller reads it (tests only); the stored column is read back by the debug inspect and dedup
- `*` (packages/server/src/domain/import/contract/service.ts): the import ops bind the owner at composition (server domain/tag/verbs/import-tag.ts:6-7, assets/verbs/import-store.ts:5-7) and ignore the ownerId argument every verb passes
- `ImportWorkloadDeps.refreshPlannerStats.ownerId` (packages/server/src/domain/import/contract/workloads.ts): passed at server import/workload-contributions.ts:48; the planner refresh (entry/compose/portability-runner.ts:253) runs ANALYZE for the whole db
- `*` (packages/server/src/domain/import/contract/errors.ts): domain error identity members no handler reads
- `*` (packages/server/src/domain/embeddings/contract/errors.ts): domain error identity members no handler reads
- `selectOwnerPasswordState.id` (packages/server/src/domain/sessions/persistence/users.ts): written at server sessions/persistence/users.ts:301; the caller reads hasPassword only
- `*` (packages/server/src/domain/tool-use/contract/errors.ts): domain error identity members no handler reads
- `RedeemInviteData.participant` (packages/server/src/domain/chat/contract/results.ts): only tests read it (scout a200c3); the redeem verb's callers take chatId
- `GuestMarshal.stopPastWindow` (packages/server/src/infra/plugin-host/marshal.ts): returned from createGuestMarshal (server infra/plugin-host/marshal.ts:653); the sandbox uses fromSettledGuest, settlementOf and parseIntoGuest and never calls it
- `PluginStoredUpgradePreview.pluginId` (packages/server/src/domain/plugin/contract/results.ts): the client keeps the plugin id it asked about; written at server plugin/verbs/preview-stored-upgrade.ts:58 only
- `EditImageSource.mime` (packages/server/src/domain/imagery/contract/params.ts): no caller builds the bytes variant; every edit passes an assetId
- `EditImageParams.mask.mime` (packages/server/src/domain/imagery/contract/params.ts): no caller passes a mask; the client edit sends source and instruction only
- `UpdateConfigParams.patch.prose` (packages/server/src/domain/rpg/contract/params.ts): neither written nor read; the RPG config patch carries no prose variant
- `OwnerRetirement.seats.chatId` (packages/server/src/domain/stats/persistence/retire-canon.ts): neither written nor read; the seat fold reads forked only
- `Sandbox.pendingHandles` (packages/server/src/infra/plugin-host/sandbox.ts): a getter only tests read (tests/server/infra/plugin-host/sandbox.test.ts:19); no production leak check calls it
- `Sandbox.alive` (packages/server/src/infra/plugin-host/sandbox.ts): a getter nothing reads
- `buildInitialParticipantRows.characters.*` (packages/server/src/domain/chat/persistence/participants-read.ts): no caller passes disabled or talkativeness; new seats take the column defaults
- `createMemoryRecallRecorder.limit` (packages/server/src/domain/chat/memory/recall/recorder.ts): no caller passes a limit; the ring uses DEFAULT_LIMIT
- `resolveTurnIdentity.triggeredBy` (packages/server/src/domain/chat/engine/turn-identity.ts): only tests pass it; production turns take the principal
- `sendSchema.*` (packages/server/src/transport/trpc/routers/chat.ts): the client send passes chatId, content, timeZone and attachments only (client chat/hooks/use-send-message.ts:138-143); guided steers ride the regenerate door
- `commitMessageSchema.personaId` (packages/server/src/transport/trpc/routers/chat.ts): Simple send passes chatId, content and timeZone only (client chat/hooks/use-composer-utilities.ts:51)
- `impersonateStreamSchema.personaId` (packages/server/src/transport/trpc/routers/chat.ts): the client impersonate never passes it
- `forkChatSchema.title` (packages/server/src/transport/trpc/routers/chat.ts): only corpus tests send it; the fork action (client message-actions-row\.tsx:224) does not
- `previewAssemblySchema.*` (packages/server/src/transport/trpc/routers/chat.ts): the client preview never passes speakerCharacterId or guided (only test stories do)
- `getShapeTraceSchema.speakerCharacterId` (packages/server/src/transport/trpc/routers/chat.ts): only test stories pass it
- `previewContextFitSchema.speakerCharacterId` (packages/server/src/transport/trpc/routers/chat.ts): only test stories pass it
- `forceCharacterTurnSchema.guided` (packages/server/src/transport/trpc/routers/chat.ts): the client force turn never passes a steer (client chat/hooks/use-roster-mutations.ts:39)
- `chatRouter.getMessageWindow.limit` (packages/server/src/transport/trpc/routers/chat.ts): the client never passes a limit; the default window stands
- `connectionRouter.tokenizeWords.target` (packages/server/src/transport/trpc/routers/connection.ts): the client never passes a target
- `*` (packages/server/src/transport/trpc/routers/discovery.ts): discovery tuning inputs (limit, minScore, relation, threshold, minCount) the client never sends; unused knobs get dropped (owner ruling)
- `imageryRouter.editImage.n` (packages/server/src/transport/trpc/routers/imagery.ts): the edit modal never sends a count
- `imageryRouter.extractPrompt.subjectCharacterId` (packages/server/src/transport/trpc/routers/imagery.ts): the extract preview never sends a subject
- `workloadsRouter.createSchedule.enabled` (packages/server/src/transport/trpc/routers/workloads.ts): the schedule dialog never sends it; a new schedule takes the default

## Why

Each member is written or declared and no production code reads it; the graph row, an ast-grep property-read sweep over ts and tsx and a literal rg found no reader outside tests. A dead member hides the live shape from the next author.

## Done when

Every listed member and its writers are gone; a scoped unwired graph run over the package reports none of the listed keys; the affected suites pass.

## Evidence

Filled at landing: what ran and where its output is.
