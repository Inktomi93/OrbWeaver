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

- `ipCertificateStatusSchemas.active.setting` (packages/contracts/src/identity/index.ts): written at server createCertificateController in domain/share/certificate/controller.ts; the share card reads setting on the obtaining and failed variants (client CertificateBody in share-ip-certificate.tsx) but not on the active variant, so an active certificate never offers a change prefilled with the address it covers
- `SimilarArtHit.score` (packages/contracts/src/search/index.ts): written at server createSimilarArt in domain/search/verbs/similar-art.ts and linked to its schema by a one-way satisfies (`SimilarArtHit` in `packages/contracts/src/search/index.ts`); the similar-art strip (client DossierBody in corpus-dossier-surface.tsx) never shows how close each hit is
- `RuleView.chatId` (packages/contracts/src/automation/index.ts): the owner kept it as the rule's scope (review b176); the rule list never says which chat a rule is scoped to, so show it there
- `refinerySchemaSummarySchema.*` (packages/contracts/src/refinery/schema-authoring.ts): the schema library carries created and updated stamps (server schemaSummaryOf in refinery/persistence/queries.ts) and never shows them; the owner stamp ruling shows such stamps
- `refineryCustomRunConfigSchema.*` (packages/contracts/src/refinery/index.ts): the custom run config names the schema and its version (server resolveStageResolution in domain/refinery/persistence/stage-resolution.ts); the run view never says which schema version a custom run used
- `CharacterEconomics.costUsd` (packages/contracts/src/stats/index.ts): the character economics row carries spend; the stats surfaces show model and call spend (client ModelsBody and EmbeddingCalls in analytics-models-tab.tsx) but not a character's
- `EmbeddingCallRow.*` (packages/contracts/src/stats/index.ts): stored and read back (server readEmbeddingCalls in domain/stats/persistence/embedding-calls.ts), sent to the analytics tab, which shows task, tokens and cost but not the provider or the input modalities
- `credentialViewSchema.*` (packages/contracts/src/credentials/index.ts): written at server toCredentialView in domain/credentials/persistence/queries.ts; the key row (client credential-key-row\.tsx) shows no added or changed time; the owner stamp rulings show entity stamps (4076, 4160)
- `RosterPresetView.createdAt` (packages/contracts/src/roster-preset/index.ts): written at server viewOf in domain/roster-preset/persistence/queries.ts; the saved rosters tile shows no stamp
- `RosterPresetSummary.createdAt` (packages/contracts/src/roster-preset/index.ts): written at server summaryOf in domain/roster-preset/persistence/queries.ts; the summary list shows no stamp
- `importPreviewItemSchema.addedSections` (packages/contracts/src/import/preview\.ts): written at server domain/import/substrate/preview\.ts:183; the import preview never lists the sections a preset import adds
- `adminProviderViewSchema.createdAt` (packages/contracts/src/inference/admin-provider.ts): sent by the connection router (server connectionRouter.adminProviders and connectionRouter.createAdminProvider in transport/trpc/routers/connection.ts); the admin provider editor shows which admin added a row (owner ruling) but not when
- `cachePolicySchema.replay.provenance` (packages/contracts/src/inference/cache-policy.ts): written by `replayProvenance` in `packages/inference/src/plan/cache.ts` and sent to the connection editor (server connectionRouter.capabilities in routers/connection.ts), which never says whether replay caching is on by default, by the provider or by the user
- `stExportRefusalSchema.error` (packages/contracts/src/import/st-export.ts): the client reads the refusal code only (client data/st-export-preview\.ts:17); the refusal's message never reaches the export dialog
- `ChatMetadata.opening` (packages/contracts/src/chat/metadata.ts): owner ruling: not worth showing, so the chat no longer stores it; the opening policy stays an input to start-chat, and a stored row that still carries the key reads unchanged
- `ImportTokenUsageBackfillResult.*` (packages/contracts/src/workloads/result.ts): the backfill counts how many turns were already measured or estimated (server settleCandidate in domain/import/verbs/backfill-token-usage.ts); the workload result row never says so

## Why

The app collects this data and never shows it. Data the app collects and never shows is a product item, not a delete (owner ruling).

## Done when

Each listed member is shown on the surface named beside it, with a test that reads it there; a scoped unwired graph run reports none of the listed keys.

## Evidence

Filled at landing: what ran and where its output is.
