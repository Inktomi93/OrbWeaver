// data/ front door — the Query/tRPC layer (UI-Arch §2.1): the typed client + options proxy, the
// pinned QueryClient, the central invalidation seam, the bus reducer + adapter, and the three
// factories every surface builds on (§13.2: a surface not using its primitive is the review flag).

export type { AuthConfig } from "@orb/contracts/auth-config";
export {
  authMeOptions,
  confirmPendingJoin,
  fetchAuthMe,
  firstRunSetup,
  login,
  pendingJoinPreviewOptions,
  signOut,
  signUpWithInvite,
  useSignupInvitePreview,
} from "./auth-bootstrap.ts";
export {
  authConfigOptions,
  fetchLiveShare,
  useAuthConfig,
  useExternalMediaBlocked,
  useLiveShare,
  useMultiHumanCapable,
  useRenderPolicyFloor,
  useUploadCaps,
} from "./auth-config.ts";
export type { ChatBusDeps } from "./bus/apply-chat-bus-event.ts";
export { markTurnStopping, recoverTurnAfterStopFailure, releaseGhostHandover, useChatBusDeps } from "./bus/chat-bus-writes.ts";
export { useBusRoom } from "./bus/use-bus-room.ts";
export { useChatBus } from "./bus/use-chat-bus.ts";
export { useOrbSocket } from "./bus/use-orb-socket.ts";
export { useRpgBus } from "./bus/use-rpg-bus.ts";
export { useUserBus } from "./bus/use-user-bus.ts";
export type { ClientRuntime } from "./client-runtime-contract.ts";
export { useCollectionCount } from "./collection-count.ts";
export type { CollectionSurface } from "./create-collection-surface.ts";
export { COLLECTION_FETCH_BATCH, createCollectionSurface } from "./create-collection-surface.ts";
export type { EntityMutateAsync } from "./create-entity-mutation.ts";
export { createEntityMutation, withProcedureInput } from "./create-entity-mutation.ts";
export { readAutomationFires } from "./fetch-automation-fires.ts";
export { fetchPluginUiSource } from "./fetch-plugin-ui-source.ts";
export { readFramePanels, rememberFramePanels } from "./frame-panels.ts";
export { readFresh } from "./fresh-read.ts";
export { HttpError, isHttpFailure, readJsonBody } from "./http-error.ts";
export { importBundle } from "./import-bundle.ts";
export { importCharacters } from "./import-characters.ts";
export { importChats } from "./import-chats.ts";
export { importTree, personaFilesOf, relativePathOf } from "./import-tree.ts";
export type { TreeImportCaps, TreeImportPlan } from "./import-tree-plan.ts";
export { plannedFiles, skippedByReason, UnsupportedFolderLayoutError } from "./import-tree-plan.ts";
export { planServedFolderImport } from "./import-tree-served.ts";
export type { ProfileZipOutcome } from "./import-tree-zip.ts";
export { importTreeZip, ProfileZipRefusedError } from "./import-tree-zip.ts";
export type { Invalidation } from "./invalidation.ts";
export { forgetGoneRoom } from "./invalidation.ts";
export { connectionWriteReads, personaWriteReads } from "./invalidation-reads.ts";
export { consumeInboundJoinToken, peekInboundJoinToken, stashInboundJoinToken } from "./join-token.ts";
export { fetchLibraryExportPreview } from "./library-export-preview.ts";
export { usePresenceRead, useRoomInputRead, useSendAvailabilityRead } from "./live-fact-reads.ts";
export { notifyNewRoomPersona } from "./new-room-persona-notice.ts";
export { peekQueryData } from "./peek-query.ts";
export { postBugReport } from "./post-bug-report.ts";
export type { PressDirection } from "./press-for-page.ts";
export { pressForPage } from "./press-for-page.ts";
export { createAppQueryClient } from "./query-client.ts";
export { QueryErrorState, QueryUnavailableState } from "./query-error-state.tsx";
export { QueryInlineStates } from "./query-inline-states.tsx";
export { restoreCardLorebook } from "./restore-card-lorebook.ts";
export type { SectionPatchVars } from "./section-patch-vars.ts";
export { seedPresetId } from "./seed-preset-id.ts";
export { clearJoinStash, peekJoinStash } from "./session-resume.ts";
export { PICKER_FIRST_OPEN_BOX, PICKER_FIRST_OPEN_BOX_WITH_DOOR, skeletonLengthFor, skeletonRowCountFor } from "./skeleton-row-metrics.ts";
export { SkeletonRows } from "./skeleton-rows.tsx";
export { fetchStExportPreview } from "./st-export-preview.ts";
export { completeReauth } from "./stale-session.ts";
export { RECOVERY_RETRY_BACKOFF_MS } from "./stream/recovery-retry.ts";
export { requireQueryBoundary, useSuspenseInfiniteQuery, useSuspenseQueries, useSuspenseQuery } from "./suspense-reads.ts";
export type { Trpc, TrpcClient, TrpcReadError } from "./trpc.ts";
export {
  chatCapabilityOptions,
  connectionBindingsOptions,
  connectionCatalogOptions,
  corpusSearchOptions,
  createTrpcClient,
  createTrpcProxy,
  RIDES_ALONE,
  roomRosterOptions,
  roomTailOptions,
  TRPCProvider,
  useTRPC,
  useTRPCClient,
} from "./trpc.ts";
export { isUploadFailure, UploadRefusedError } from "./upload-asset.ts";
export { DocumentUploadRefusedError, uploadDocument } from "./upload-document.ts";
export { useCardFrame } from "./use-card-frame.ts";
export { useCarriedAppearance } from "./use-carried-appearance.ts";
export { useColorQuotedSpeech } from "./use-color-quoted-speech.ts";
export { useDisplayEntries, useDisplayScripts, usePrefetchDisplayScripts } from "./use-display-scripts.ts";
export { useDecisionQuery, useGatedQuery } from "./use-gated-query.ts";
export { useHuskReaper } from "./use-husk-reaper.ts";
export { IdsContext, useIds } from "./use-ids.ts";
export { useInvalidation } from "./use-invalidation.ts";
export { useOfferedSizePresets } from "./use-offered-size-presets.ts";
export { useOpenRefinery } from "./use-open-refinery.ts";
export type { PluginDisplayRow } from "./use-plugin-display-text.ts";
export { usePluginDisplayText } from "./use-plugin-display-text.ts";
export { usePluginFrameMint } from "./use-plugin-frame.ts";
export { usePluginMacroPlanes } from "./use-plugin-macro-planes.ts";
export { usePromptMacroSuggestions } from "./use-prompt-macro-suggestions.ts";
export { useReattributePersona } from "./use-reattribute-persona.ts";
export type { SessionRecoveryState } from "./use-session-recovery.ts";
export { useSessionRecovery } from "./use-session-recovery.ts";
export { useSettingsViewerView, useViewerIsAdmin } from "./use-settings-viewer-view.ts";
export { useStartChat } from "./use-start-chat.ts";
export { useUploadAsset } from "./use-upload-asset.ts";
export { useWarmSavedRosters } from "./use-warm-saved-rosters.ts";
export type { WordListStatus } from "./use-word-status.ts";
export { listEntries, useWordStatus } from "./use-word-status.ts";
export {
  useCreateWordList,
  useImportWords,
  useMoveWords,
  useRemoveWordList,
  useRemoveWords,
  useRenameWordList,
  useUpdateWordList,
} from "./word-list-mutations.ts";
