// The node helpers door: Node-side helpers that never load the server graph at import, importable outside vitest.

export { loadAppearancePreset } from "@orb/tooling/floor/appearance/appearance-flags";
export type { AnthropicStreamEvent } from "./anthropic-stream.ts";
export {
  anthropicSse,
  anthropicTextReply,
  messageEnd,
  messageStart,
  redactedThinkingBlock,
  textBlock,
  textMessage,
  thinkingBlock,
  toolUseBlock,
  webSearchBlocks,
} from "./anthropic-stream.ts";
export { prepareBackupFolder } from "./backup-folder.ts";
export { bootGrantFor } from "./boot-grant.ts";
export { assertEventSequence } from "./chat/assertions.ts";
export type { ChromiumIdentity } from "./chromium-processes.ts";
export {
  chromiumDescendantIdentities,
  identityKey,
  leakChromiumArgs,
  livingChromiumIdentities,
  terminateChromiumIdentities,
  watchChromiumDescendants,
} from "./chromium-processes.ts";
export {
  assertPrivateCorpusNetwork,
  assertPrivateCorpusOutput,
  assertPrivateCorpusOutputArguments,
  isPrivateCorpusConfigArgument,
  loadCorpusFixture,
} from "./corpus.ts";
export { CORPUS_STRUCTURED_REPLIES, offeredToolNames } from "./corpus-provider.ts";
export { quietRpgCall } from "./corpus-rpg-wire.ts";
export { createTestEnv } from "./env.ts";
export { failOnExportNote } from "./export-notes.ts";
export { makeRuleView } from "./factories/automation-view.ts";
export { makeChatDetail, makeChatId, makeChatSummaryView, makeMessageView, makeRedeemInviteResult } from "./factories/chat-view.ts";
export { makePluginRow, makePluginScriptedPage } from "./factories/plugin-view.ts";
export { makePortableChat, makePortableGame, makePortableMessage, makePortableTurnSnapshot } from "./factories/portable-chat.ts";
export { makePresetDetail, makePresetSummary } from "./factories/preset-view.ts";
export { principal } from "./factories/principal.ts";
export {
  capabilityReadOf,
  carriesHistory,
  holdsSession,
  makeCachePolicy,
  makeResolved,
  makeResolvedView,
  resolvedFor,
  TEST_BASE_URL,
  TEST_OWNER_ID,
  TEST_PROVIDER_ID,
  transcriptConnection,
} from "./factories/resolved-connection.ts";
export { makeTagView } from "./factories/tag-view.ts";
export type { FakeAcme } from "./fake-acme.ts";
export { startFakeAcme } from "./fake-acme.ts";
export { startFilmstripAuthFixture } from "./filmstrip-auth-fixture.ts";
export { freeLoopbackPort } from "./free-port.ts";
export { requestWithHost } from "./host-request.ts";
export { warningCodes } from "./inference-warnings.ts";
export {
  DEBUG_SIGNAL_SENT,
  INSPECTOR_OPENED,
  inspectorPortOptions,
  loopbackListening,
  sendDebugSignalsFromSandbox,
  startStandIn,
} from "./inspector-signal.ts";
export { lanAddress } from "./lan-address.ts";
export { readLinearTime } from "./linear-time.ts";
export { magicBytes } from "./magic-bytes.ts";
export { attachNativeFile } from "./native-attachments.ts";
export { CLIENT_ID, createNativeIssuer, ISSUER, NATIVE_OIDC_SETTINGS } from "./oidc-issuer.ts";
export type { OpenAiReply, OpenAiServer, RecordedRequest, ResponsesReply } from "./openai-server.ts";
export { openAiResponsesServer, openAiServer, recordRequest, SLEEP_PROBE_SUFFIX } from "./openai-server.ts";
export type { TerminalFrameOptions } from "./provider-stream.ts";
export { terminalSseLine } from "./provider-stream.ts";
export type { ProviderTape, ProviderTapeStep } from "./provider-tape.ts";
export {
  PROVIDER_TAPE_DIR,
  PROVIDER_TAPE_RECORD_DIR,
  PROVIDER_TAPE_RECORD_ENV,
  providerTapeLeaks,
  RPG_LOOP_JOURNEYS,
  readProviderTape,
  scrubTapeFrame,
  writeProviderTape,
} from "./provider-tape.ts";
export type { TrpcRequestFilter } from "./route-trpc.ts";
export { abortProcedure, isTrpcRequestFor, matchesTrpcRequestInput, readTrpcOutput } from "./route-trpc.ts";
export type { SdkPrivateDiagnosticInput, SdkPrivateDiagnosticResult, SdkScriptSpawn } from "./sdk-process.ts";
export {
  createSdkProcessSpawner,
  readSdkProcessInput,
  SDK_PRIVATE_DIAGNOSTIC_SINKS,
  SDK_SCRIPT_IDENTITY_TYPE,
  sdkPrivateDiagnosticResultSchema,
} from "./sdk-process.ts";
export { SECRET_BOX_TEST_KEY } from "./secret-box-key.ts";
export {
  PROCESS_ROUTES,
  SIGNAL_ROUTE_REMOVED,
  signalReportSchema,
  signalRoutesSource,
  startVictim,
  withoutPreload,
} from "./signal-routes.ts";
export { STORY_SHOT_DIR } from "./story-shot.ts";
export { SURFACE_CHECKS } from "./surface-audit.ts";
export type { PreparedSurfaceData } from "./surface-data.ts";
export { assertSurfaceRunOutput, createSurfaceArtifactRun, openPreparedSurfaceRoot, prepareSurfaceData } from "./surface-data.ts";
export {
  initializeSurfaceAgentEntry,
  prepareSurfaceAgentReport,
  SURFACE_AGENT_ENTRY,
  SURFACE_AGENT_SUMMARY,
  surfaceReadCommand,
} from "./surface-index-reporter.ts";
export type { SurfaceRunConfig, SurfaceWalkOptions } from "./surface-run.ts";
export {
  assertSurfaceLocalExecution,
  readSurfaceOutputRoot,
  readSurfaceRunConfig,
  SURFACE_BOOT_DIAGNOSTIC_TITLE,
  SURFACE_CLIENT_BUILD_MODE,
  SURFACE_NATIVE_TIMEOUT_MS,
  SURFACE_OUTPUT_ROOT_ENV,
  SURFACE_RUN_CONFIG_ENV,
  surfaceArtifactModes,
  surfaceClientBuildEnvironment,
  surfaceClientBuildKey,
  surfaceNativeTimeout,
  surfaceRunConfigSchema,
} from "./surface-run.ts";
export { ownedTempDir } from "./temp-dir.ts";
export type { TlsAnswer } from "./tls-hop.ts";
export { tlsRequest } from "./tls-hop.ts";
export { toyIds, toyPieces, vllmTokenizeResponse } from "./vllm-tokenizer.ts";
export { webVitalsSource } from "./web-vitals-source.ts";
export { GENERAL_NAME_IP_TAG, ipBytes, ipCertificatePem, readCsr } from "./x509.ts";
