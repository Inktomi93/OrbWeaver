---
kind: work
status: blocked
updated: 2026-12-01
priority: P3
challenge: A
scores: 3,2,2,2,2
area: contracts
blocked: on 4284
plan: unwired-code
---

# Show the collected data contracts holds and never displays that the unwired judge pass found

## What

- `ipCertificateStatusSchemas.active.setting` (packages/contracts/src/identity/index.ts): written at server domain/share/certificate/controller.ts:137; the share card reads setting on the obtaining and failed variants (client share-ip-certificate.tsx:67,80,87) but not on the active variant, so an active certificate never offers a change prefilled with the address it covers
- `SimilarArtHit.score` (packages/contracts/src/search/index.ts): written at server domain/search/verbs/similar-art.ts:63 and linked to its schema by a one-way satisfies (contracts search/index.ts:365); the similar-art strip (client corpus-dossier-surface.tsx:275) never shows how close each hit is
- `RuleView.chatId` (packages/contracts/src/automation/index.ts): the owner kept it as the rule's scope (review b176); the rule list never says which chat a rule is scoped to, so show it there
- `refinerySchemaSummarySchema.*` (packages/contracts/src/refinery/schema-authoring.ts): the schema library carries created and updated stamps (server refinery/persistence/queries.ts:499-500) and never shows them; the owner stamp ruling shows such stamps
- `refineryCustomRunConfigSchema.*` (packages/contracts/src/refinery/index.ts): the custom run config names the schema and its version (server domain/refinery/persistence/stage-resolution.ts:47); the run view never says which schema version a custom run used
- `CharacterEconomics.costUsd` (packages/contracts/src/stats/index.ts): the character economics row carries spend; the stats surfaces show model and call spend (client analytics-models-tab.tsx:110,169) but not a character's
- `EmbeddingCallRow.*` (packages/contracts/src/stats/index.ts): stored and read back (server domain/stats/persistence/embedding-calls.ts:26), sent to the analytics tab, which shows task, tokens and cost but not the provider or the input modalities
- `credentialViewSchema.*` (packages/contracts/src/credentials/index.ts): written at server domain/credentials/persistence/queries.ts:177-178; the key row (client credential-key-row\.tsx) shows no added or changed time; the owner stamp rulings show entity stamps (4076, 4160)
- `RosterPresetView.createdAt` (packages/contracts/src/roster-preset/index.ts): written at server domain/roster-preset/persistence/queries.ts:206; the saved rosters tile shows no stamp
- `RosterPresetSummary.createdAt` (packages/contracts/src/roster-preset/index.ts): written at server domain/roster-preset/persistence/queries.ts:223; the summary list shows no stamp
- `importPreviewItemSchema.addedSections` (packages/contracts/src/import/preview\.ts): written at server domain/import/substrate/preview\.ts:183; the import preview never lists the sections a preset import adds
- `adminProviderViewSchema.createdAt` (packages/contracts/src/inference/admin-provider.ts): sent by the connection router (server transport/trpc/routers/connection.ts:265,270); the admin provider editor shows which admin added a row (owner ruling) but not when
- `cachePolicySchema.replay.provenance` (packages/contracts/src/inference/cache-policy.ts): written at inference funnel/resolve-cache.ts:92-93 and sent to the connection editor (server routers/connection.ts:124), which never says whether replay caching is on by default, by the provider or by the user
- `stExportRefusalSchema.error` (packages/contracts/src/import/st-export.ts): the client reads the refusal code only (client data/st-export-preview\.ts:17); the refusal's message never reaches the export dialog
- `ChatMetadata.opening` (packages/contracts/src/chat/metadata.ts): owner ruling: not worth showing, so the chat no longer stores it; the opening policy stays an input to start-chat, and a stored row that still carries the key reads unchanged
- `ImportTokenUsageBackfillResult.*` (packages/contracts/src/workloads/result.ts): the backfill counts how many turns were already measured or estimated (server domain/import/verbs/backfill-token-usage.ts:48,52); the workload result row never says so

## Why

The app collects this data and never shows it. Data the app collects and never shows is a product item, not a delete (owner ruling).

## Done when

Each listed member is shown on the surface named beside it, with a test that reads it there; a scoped unwired graph run reports none of the listed keys.

## Evidence

Filled at landing: what ran and where its output is.
