// @orb/db/schema — THE BARREL (judged by tests/db/schema/module-structure.suite.test.ts). EVERY schema file MUST be
// re-exported here: a file missing from this barrel is silently dropped from `typeof schema`, so its
// tables vanish from migrations AND from the drizzle relational query API. When a Wave-1 slice replaces
// a stub, its tables become live automatically through these re-exports — no edit needed here.
//
// `client.ts` imports this as `* as schema` to type `Db` over `NodeSqliteDatabase<typeof schema>`; the test
// freshDb helper imports it to push the DDL. The list is ALPHABETICAL (biome's import-organize sorts it)
// and MUST stay complete — every schema file + relations. Reserved cross-cutting: users, audit,
// relations. Wave-1 producers: everything else (currently stubs).
//
// ── `json_valid` ON THE JSON COLUMNS: DECIDED, AND THE DECISION IS NO ────────────────
// 72 `mode:"json"` columns across this package carry zero `json_valid(...)` CHECKs. The finding is real
// and its mechanism is worth knowing: byte-level corruption throws inside DRIZZLE'S OWN `JSON.parse` on
// read, BEFORE `kit/parsers.ts`'s zod `.catch()` recovery can see it — so that recovery only ever helps
// the valid-JSON/wrong-shape case, never the corrupt-bytes one.
//
// It is still a POSTURE question rather than a defect, and the posture is unchanged: this package
// deliberately trusts its OWN db files (D20/D23 — functional ownership and centralized mutation seams
// over physical constraints), every writer serialises through drizzle rather than hand-writing text, and
// there is no untrusted producer of these columns. Against that, 72 CHECKs is a real migration cost and a
// permanent per-write validation cost on the hottest tables in the schema (`messages`, `message_variants`,
// `rpg_snapshots`), bought against a failure mode — on-disk byte rot — that a CHECK cannot prevent either,
// since it validates at WRITE time and the corruption happens after. The honest guard for that failure is
// the backup/restore path, which exists.
// REVISIT IF: an external producer ever writes one of these columns directly, or a corrupt-blob read is
// ever actually observed. Until then, recorded and closed — not re-derived.

export { assetKinds, assets } from "./assets.ts";
export { auditLogs } from "./audit.ts";
export {
  AUTOMATION_FIRE_STORAGE_OUTCOMES,
  automationFires,
  automationOwnerBudgets,
  automationRuleState,
  automationRules,
  globalVariables,
} from "./automation.ts";
export { agentGrants, buddies, buddyDrawnSheets, buddyHatchRows, buddyHatchRuns, buddyReactions, buddySettings } from "./buddy.ts";
export { characterPersonas, characterSnapshots, characters } from "./character.ts";
export {
  chatEvents,
  chatGenerationObservations,
  chatHandoffResumptions,
  chatImportClaims,
  chatInjections,
  chatInvites,
  chatLocks,
  chatMemoryStrikes,
  chatParticipants,
  chats,
  messageAssets,
  messageReactions,
  messages,
  messageVariants,
  pendingTurns,
} from "./chat.ts";
export { userConnections } from "./connection.ts";
export { connectionBindings, PROVIDER_ROW_ORIGINS, type ProviderRowOrigin, pluginProviderClaims, providerRows } from "./connection-bindings.ts";
export { documentUploads, userCredentials } from "./credentials.ts";
export { characterDocuments, chatDocuments, documents, globalDocuments } from "./databank.ts";
export {
  characterKeywordProfiles,
  characterSummaries,
  digestThemeAssignments,
  duplicateCharacterPairs,
  duplicateChatPairs,
  keywordCooccurrence,
  themeClusters,
} from "./discovery.ts";
export {
  characterEmbeddings,
  chatDigestSpeakers,
  chatDigests,
  chatSegments,
  documentChunks,
  embeddingCalls,
  embedGenerations,
  embedGenerationTargets,
  embedSpaceState,
  imageAnalyses,
  imageEmbeddings,
  imageIndexSkips,
} from "./embeddings.ts";
export { galleryItems } from "./gallery.ts";
export { imageryGenerations, imageryImportCalls } from "./imagery.ts";
export { notifications } from "./notifications.ts";
export { personas } from "./persona.ts";
export { adminDistributedPlugins, pluginAssets, pluginKv, plugins } from "./plugin.ts";
export { presets } from "./preset.ts";
export { rateLimitBuckets } from "./rate-limit.ts";
export { refineryRuns, refinerySchemas, refinerySessions } from "./refinery.ts";
export { characterRegexScripts, chatRegexScripts, globalRegexScripts, presetRegexScripts, regexScripts } from "./regex.ts";
export { usersRelations } from "./relations.ts";
export { rosterPresetMembers, rosterPresetRules, rosterPresets } from "./roster-preset.ts";
export { rpgCheckpoints, rpgGames, rpgJournal, rpgSheets, rpgSnapshots, rpgTurnToolCalls } from "./rpg.ts";
export { sessionEntries } from "./sdk-session.ts";
export { oidcPendingSignups, oidcTransactions, sessions } from "./sessions.ts";
export { settings, themes, userSeedLedger, userSettings } from "./settings.ts";
export { characterStats, dailyStats, modelStats, ownerStats, spendLedger, statsCanonVersions } from "./spend.ts";
export { characterTags, chatTags, personaTags, presetTags, tags, worldBookTags } from "./tag.ts";
export { UNVERIFIED_SUBJECT_ISSUER, users } from "./users.ts";
export { wordLists } from "./word-lists.ts";
export { workloadSchedules, workloads } from "./workloads.ts";
export { characterBooks, chatBooks, globalBooks, personaBooks, worldBooks, worldEntries } from "./world-info.ts";
