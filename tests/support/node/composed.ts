// The composed door: helpers that load the server graph. Integration files import it behind the setupFiles warm.

// A summarize call is recognised on the provider wire by the production prompt lead.
export { SUMMARIZE_TRANSCRIPT_MARKER } from "@orb/server/domain/chat";
// The production crypto a root's `sessionsCrypto` option defaults to; a suite builds one to spy on before the root closes over it.
export { SessionsCrypto } from "@orb/server/entry/compose";
// A suite reads an exported archive through the production extractor, the same hardened unzip an import meets.
export { extractZip } from "@orb/server/infra/storage/zip";
export { readAccounts } from "./admin/accounts.ts";
export type { AtlasBootOptions, CannedResponse } from "./atlas-guest.ts";
export { bootAtlas, bootAtlasDates, lastAtlasState } from "./atlas-guest.ts";
export { prepareBackupFolder } from "./backup-folder.ts";
export { casOf, storeThenDamageBlob } from "./cas.ts";
export { readRoomCanon } from "./chat/canon.ts";
export type { StoredAvatar } from "./chat/cast.ts";
export { addCharacter, addPersona, startRoom, storeAvatar } from "./chat/cast.ts";
export type { CompactionMarker } from "./chat/compaction-marker.ts";
export { readCompactionMarker } from "./chat/compaction-marker.ts";
export type { ChatRoot, ChatRootOptions } from "./chat/composed.ts";
export { createChatRoot } from "./chat/composed.ts";
export { meteredRoom } from "./chat/metered-room.ts";
export {
  assertPrivateCorpusNetwork,
  assertPrivateCorpusOutput,
  assertPrivateCorpusOutputArguments,
  cloneCorpusFixture,
  createCorpusCapsule,
  createCorpusHarness,
  isPrivateCorpusConfigArgument,
  loadCorpusFixture,
  privateCorpusParent,
  publishCorpusFixture,
  rethrowPrivateCorpusFailure,
  writePrivateCorpusFixture,
} from "./corpus.ts";
export {
  CORPUS_ALTERNATE_EMBED_MODEL,
  seedCorpusActors,
  seedCorpusConnections,
  seedEmbeddingConnection,
  seedRecallCorpus,
  seedRecallRoom,
} from "./corpus-actors.ts";
export { captureCookieAuth, seedCorpusAccount } from "./corpus-auth.ts";
export { captureCorpusRead } from "./corpus-capture.ts";
export { createFirstBootHarness } from "./corpus-first-boot.ts";
export type { CorpusPluginGit } from "./corpus-plugin-git.ts";
export { CORPUS_PLUGIN_GIT_URL, createCorpusPluginGit } from "./corpus-plugin-git.ts";
export {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  loadCorpusPassageEncoder,
} from "./corpus-provider.ts";
export { createCorpusRecipe, prepareCorpusSnapFixture, runCorpusSnapConsumer } from "./corpus-recipe.ts";
export { consentingHostOf, personasForParticipantsOf } from "./cross-feature.ts";
export type { CountedDb, DbStatementHold, HeldDb, HeldStatement, OwnedBuddyDb, OwnedDb, OwnedFileDb, SchemaSnapshot } from "./db.ts";
export {
  createDbStatementHold,
  freshBuddyDb,
  freshCountedDb,
  freshDb,
  freshHeldDb,
  latestSchemaSnapshot,
  migrationsBefore,
  migrationsBeforeLatest,
  migrationsHolding,
  migrationsThrough,
  ownBuddyDb,
  ownDb,
  ownFileDb,
  SHIPPED_BUDDY_MIGRATIONS,
  SHIPPED_MIGRATIONS,
  schemaStatementsSince,
} from "./db.ts";
export type { DbFault, ReadAfterBatchFault } from "./db-faults.ts";
export { failReadAfterBatch, plantTrigger, refuseWrites, withheldTable } from "./db-faults.ts";
export { createTestEnv } from "./env.ts";
export { makeAssetBytes, makeSizedImageBytes, seedAsset } from "./factories/asset.ts";
export { seedAutomationRule, seedAutomationTestFires, seedUndecodableAutomationRule } from "./factories/automation.ts";
export { seedBuddyLoopEntry, seedMissingBuddyCompanion, seedOpenBuddyBuild, seedSnapshotsToCap } from "./factories/buddy.ts";
export { seedCharacter } from "./factories/character.ts";
export type { TranscriptLine } from "./factories/chat.ts";
export { seedCallerInvite, seedChat, seedChatInvite, seedInvitedChatParticipant, seedTranscript, transcriptFile } from "./factories/chat.ts";
export { makeKeyedEvidence, makeResolvedSecret } from "./factories/credentials.ts";
export { backfillCustomBake } from "./factories/custom-backfill.ts";
export type { OwnerRowDamage } from "./factories/damaged-owner.ts";
export { damageOwnerRow } from "./factories/damaged-owner.ts";
export { seedCharacterDistillations } from "./factories/discovery.ts";
export {
  plantForeignCardBackground,
  plantForeignCatalogSnapshot,
  plantForeignRoomBackground,
  plantForeignSettingsBytes,
  plantForeignSettingsValue,
} from "./factories/foreign-build.ts";
export { plantLegacyZeroCanon } from "./factories/legacy-canon.ts";
export { plantLegacyCheckpoint } from "./factories/legacy-checkpoint.ts";
export { plantFactlessEmbedGenerations } from "./factories/legacy-embeddings.ts";
export { plantMemberOperatorRun, plantMemberOperatorSchedule } from "./factories/legacy-operator-runs.ts";
export {
  plantLeglessReplyCost,
  plantPreEstimatedFlagRetiredSpend,
  plantPreEstimatedShareRollups,
  plantPreRouteUsageLegs,
  plantReasonlessUnpricedLeg,
  plantReasonlessUnpricedVariant,
} from "./factories/legacy-usage.ts";
// The memory-backfill room whose provider answers each summarize call, shared by the estimate suites.
export { createMemoryBackfillRoom, MEMORY_BACKFILL_BLOCK_SIZE, memoryBackfillLines } from "./factories/memory-backfill-room.ts";
export { seedMessage } from "./factories/message.ts";
export type { PeerLease } from "./factories/peer-replica.ts";
export { seedPeerLease } from "./factories/peer-replica.ts";
export { seedPersona } from "./factories/persona.ts";
export {
  makePluginBundle,
  PLUGIN_ZIP_MTIME_SECONDS_RANGE,
  seedDistributedPlugin,
  seedInstalledPlugin,
  seedPluginGrant,
} from "./factories/plugin.ts";
export type { GuestOps, GuestRun } from "./factories/plugin-guest.ts";
export { guestRunner, installGuest, installMacroGuest } from "./factories/plugin-guest.ts";
export { seedPreset } from "./factories/preset.ts";
export { seedAdminProvider } from "./factories/provider.ts";
export { seedGlobalRegexScript, seedRegexScript } from "./factories/regex.ts";
export { seedRpgCheckpoint, seedRpgGame } from "./factories/rpg.ts";
export { seedUserSettings } from "./factories/settings.ts";
// The summarizer reply a scripted provider answers a summarize call with.
export { summaryReply } from "./factories/summary-reply.ts";
export { seedCreatedTag } from "./factories/tag.ts";
export { createQueueScanner, seedWorkloadSchedule } from "./factories/workload.ts";
export type { PhysicalPeer, PhysicalPeerFetch } from "./physical-peer.ts";
export { servePhysicalPeer } from "./physical-peer.ts";
export type { LibraryExport } from "./portability-box.ts";
export {
  exportLibrary,
  generateOwnerPicture,
  imageProvider,
  readLibraryExport,
  restoreBundle,
  restoreBundleRun,
  restoreBundleTally,
  SIGNED_IN_ROUTE,
  signedInBox,
  WORKLOAD_DEADLINE_MS,
} from "./portability-box.ts";
export { connectDevice, isOnline } from "./presence.ts";
export { physicalSdkScenario } from "./sdk-physical-scenario.ts";
export type { SdkPolicyRoom, SdkPolicyRoomOptions, SdkScriptRoom, SdkScriptRoomOptions } from "./sdk-room.ts";
export { readDebugOutcomes, SDK_ROOM_CREDENTIAL, SDK_ROOM_MARKER, SDK_ROOM_MODEL, SDK_ROOM_REPLY, sdkRoom } from "./sdk-room.ts";
export { SDK_STATS_CACHE_1H, SDK_STATS_REPLY, SDK_STATS_THINKING } from "./sdk-scenario.ts";
export { scriptedSdkSpawner } from "./sdk-spawner.ts";
export { serveSdkWireProxy } from "./sdk-wire-proxy.ts";
export type {
  NativeServerHarnessOptions,
  NativeServerTestHarness,
  ServerHarnessOptions,
  ServerRuntimeTime,
  ServerTestHarness,
  UnclaimedServerTestHarness,
} from "./server.ts";
export { configureOidc, createServerHarness, INTERNAL_CALLER_USER_AGENT, SECRET_BOX_TEST_KEY } from "./server.ts";
export { claimShareOwner, readRelayStarts, relayExecutable, relayProgram, SHARE_OWNER_PASSWORD } from "./share.ts";
export { requireShowcaseBundle, requireShowcaseManifest } from "./showcase-bundle.ts";
export { bootShowcase } from "./showcase-guest.ts";
export { createTestLogger } from "./test-logger.ts";
export type { UserBusEar } from "./user-bus-heard.ts";
export { hearUserBus } from "./user-bus-heard.ts";
