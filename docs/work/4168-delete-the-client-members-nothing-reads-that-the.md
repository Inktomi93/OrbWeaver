---
kind: work
status: doing
updated: 2026-11-28
priority: P3
challenge: C
area: client
lane: wt/agent-a443c924bc3c4031b
plan: unwired-code
---

# Delete the client members nothing reads that the unwired judge pass found

## What

- `RoleBindingView.resolved.capability` (packages/client/src/lib/connection-roles.ts): the role binding view's resolved capability reaches no reader (graph: no read; rg: the role slot reads connectionId only)
- `CharacterDetailState.characterId` (packages/client/src/lib/contribution-contracts.ts): the character detail contribution seam has no contributor (scout ac30fc: "DELETE as a seam; no one is waiting for it")
- `createDrillSelectionStore.secondary` (packages/client/src/state/create-drill-selection-store.ts): both overloads return the same store and the implementation ignores `_options` (client state/create-drill-selection-store.ts:61); the flag does nothing
- `TurnSlot.*` (packages/client/src/state/chat-stream-types.ts): the completed and aborted slot variants carry intent, messageId and reason (client state/chat-stream.ts:249,260), and nothing reads them off those variants; the ghost row and composer read phase and handover
- `StreamFailureEvent.message` (packages/client/src/data/bus/post-event-source.ts): written at client data/bus/post-event-source.ts:72; the failure listener reads the event's type and status, not message
- `DocumentUploadRefusedError.status` (packages/client/src/data/upload-document.ts): written at client data/upload-document.ts:35; the upload's catch reads message only
- `NextTurnLine.state` (packages/client/src/features/chat/lib/next-turn-line.ts): the named and checking variants (client chat/lib/next-turn-line.ts:49-50) say nothing by design and no caller reads their state; the composer reads state only on a refusal (composer-next-turn-line.tsx:72-73), so the line can be the refusal or null
- `RowAttribution.avatarAssetId` (packages/client/src/features/chat/lib/attribution.ts): no row renderer reads avatarAssetId (rg: only the writers at client chat/lib/attribution.ts:47,55,222); the avatar draws from avatarHash
- `useRoomGalleryDoor.characterName` (packages/client/src/features/chat/hooks/use-room-gallery-door.ts): the caller uses open() only; the name already rides into openCharacterGallery (client chat/hooks/use-room-gallery-door.ts:20)
- `renderRowAvatar.role` (packages/client/src/features/chat/components/message-row-avatar.tsx): passed at client ghost-message-row\.tsx:493 and message-row\.tsx:336; renderRowAvatar never reads it
- `UpdateVerdict.proof` (packages/client/src/features/plugin/components/plugin-row-leaves.tsx): written at client plugin-row-leaves.tsx:136,145; the update row renders from the verdict's kind and never reads proof
- `RenderWidget.value` (packages/client/src/features/refinery/lib/render-plan.ts): the const widget's value (client refinery/lib/render-plan.ts:233) is never drawn; the payload view renders the const variant without it
- `SchemaDraft.*` (packages/client/src/features/refinery/lib/schema-draft.ts): schemaDraftIssuesOf takes description and stage (client schema-editor-dialog.tsx:321) and checks only name and schema
- `RegexPipelineRun.subjectIsGlobal` (packages/client/src/features/regex/lib/regex-pipeline.ts): the panel reads plan.subjectIsGlobal (client regex/components/regex-pipeline-panel.tsx:205,278), never the run's copy
- `Rhythm.busiestDay.day` (packages/client/src/features/stats/lib/local-calendar-folds.ts): the busiest-day line formats start (client stats/components/rhythm-figures.tsx:33), never day
- `IpCertificateRefusalView.code` (packages/client/src/features/user-admin/lib/share-model.ts): written at client user-admin/lib/share-model.ts:271; the refusal line reads message only
- `CharacterDetailContribution.anchor` (packages/client/src/lib/contribution-contracts.ts): same empty seam as CharacterDetailState.characterId
- `TrpcOpLogEntry.input` (packages/client/src/lib/trpc-devlog.ts): declared and never written or read; the devlog records the op name and timing only
- `AppearanceCarrierRow.dependsOn` (packages/client/src/lib/appearance-carrier-manifest.ts): no manifest row declares dependsOn; the matrix copy (kit appearance-manifest/index.ts:449) always yields \[]; drop it with incompatibleWith
- `ChatSettingsSectionContribution.when` (packages/client/src/lib/contribution-contracts.ts): no chat settings section sets when; the filter at client chat/components/settings-context-tab.tsx:460 always passes
- `ContextTabDef.badge` (packages/client/src/lib/registry-contracts.ts): no context tab declares a badge (only tests do); the projection at client lib/registry-contracts.ts:219 always yields null
- `optionFor.description` (packages/client/src/features/chat/components/appearance-chat-style-cards.tsx): no chat style option carries a description; the spread at client appearance-chat-style-cards.tsx:60 never fires

## Why

Each member is written or declared and no production code reads it; the graph row, an ast-grep property-read sweep over ts and tsx and a literal rg found no reader outside tests. A dead member hides the live shape from the next author.

## Done when

Every listed member and its writers are gone; a scoped unwired graph run over the package reports none of the listed keys; the affected suites pass.

## Evidence

Filled at landing: what ran and where its output is.
