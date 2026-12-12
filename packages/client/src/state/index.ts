// state/ front door — ALL gated Zustand stores + the client-state types (UI-Arch §2.1/§5). Server state NEVER lives here
// (TanStack Query owns it); these are the transient/device-local concerns. Store minting has THREE doors, all
// devtools-instrumented + action-labeled: `createGatedStore` (hook-shaped singletons), `createEntityDraftStore` (persist-shaped,
// per-entity vanilla factories), and `createPersistedStore` (hook-shaped singletons that persist to storage).

export {
  activeChatId,
  chatDeletedFromList,
  chatSectionSelection,
  clearNewChatIntent,
  clearRoomInvite,
  enterCreatedChat,
  goToLanding,
  holdRoomForSend,
  type NewChatIntent,
  openChatMoment,
  openNewChatPicker,
  openRoomInvite,
  resumeChat,
  selectChat,
  selectChatFromList,
  subscribeHuskAbandoned,
  useActiveChatHandle,
  useActiveChatId,
  useNewChatIntent,
  useRoomInviteRequest,
} from "./active-chat-store.ts";
export { setAnalyticsSearchQuery, useAnalyticsSearchQuery } from "./analytics-search-store.ts";
export { clearAnalyticsSelection, selectAnalyticsCharacterFromList, useSelectedAnalyticsCharacterId } from "./analytics-selection-store.ts";
export {
  APPEARANCE_BOOT_AXES,
  DATA_THEME_ATTR,
  rememberAppearanceBootHint,
  rememberDataThemeHint,
  useAppearanceBootHint,
} from "./appearance-boot-hint.ts";
export { assembleChrome } from "./assemble-chrome.ts";
export type { AuthedComposition } from "./authed-composition.ts";
export type { DenSessionView } from "./buddy-session-selection-store.ts";
export {
  consumeDenReview,
  denSectionSelection,
  isDenSessionView,
  openBuddySession,
  openDenChat,
  openDenHatch,
  openDenInbox,
  reviewBuddySession,
  selectBuddySession,
  selectDenSubjectFromList,
  showDenSessionView,
  useDenReviewPending,
  useDenSessionView,
  useDenSubject,
} from "./buddy-session-selection-store.ts";
export { closeCharacterGallery, openCharacterGallery, useCharacterGalleryTarget } from "./character-gallery-store.ts";
export {
  clearCharacterFilters,
  cycleTagFilter,
  setBulkMode,
  setCharacterSearch,
  setCharacterSortMode,
  setCharacterViewMode,
  toggleFavoritesOnly,
  toggleFiltersOpen,
  toggleShowArchived,
  toggleSpoilerBlur,
  useCharacterBulkMode,
  useCharacterSearch,
  useCharacterSortMode,
  useCharacterViewMode,
  useFavoritesOnly,
  useFiltersOpen,
  useShowArchived,
  useSpoilerBlur,
  useTagFilter,
} from "./character-library-store.ts";
export {
  CHARACTER_TRUST_TAB_ID,
  characterSectionSelection,
  clearCharacterFacet,
  clearCharacterSelection,
  openCharacterTrust,
  selectCharacter,
  selectCharacterFacet,
  useSelectedCharacterFacetId,
  useSelectedCharacterId,
} from "./character-selection-store.ts";
export { clearRequestedCharacterTrust, useRequestedCharacterTrust } from "./character-trust-request-store.ts";
export { setChatContextSectionOpen, useChatContextSectionOpen } from "./chat-context-section-open-store.ts";
export { type ActiveChatHandle, isLanding } from "./chat-handle.ts";
export type { ChatListCharacterFilter } from "./chat-list-filter-store.ts";
export {
  clearChatListCharacterFilter,
  setChatListCharacterFilter,
  setChatListMonth,
  setChatListSearch,
  useChatListCharacterFilter,
  useChatListMonth,
  useChatListSearch,
} from "./chat-list-filter-store.ts";
export { clearChatMoment, consumeChatMoment, useChatMoment } from "./chat-moment-store.ts";
export { consumeReturnFocus, useReturnedChat } from "./chat-return-store.ts";
export {
  chatStream,
  heldGhostMessageId,
  isLiveTurnPhase,
  subscribeUserMessageCommitted,
  useGhostExtendsMessageId,
  useGhostSpeakerCharacterId,
  useHeldGhost,
  useRecallState,
  useSwipeTargetMessageId,
  useTurnCommittedMessageId,
  useTurnPhase,
  useTurnSlot,
  useTurnSpeakerCharacterId,
} from "./chat-stream.ts";
export type { ChatStreamApi, RecallState, StoppablePhase, TurnSlot } from "./chat-stream-types.ts";
export type { ActionChromeEntry, ChromeEntry, ChromePresentation } from "./chrome-registry.ts";
export { mobileBarCuration, sheetOverflowChrome } from "./chrome-registry.ts";
export { useChromeRegistry } from "./chrome-registry-context.ts";
export { ChromeRegistryProvider } from "./chrome-registry-provider.tsx";
export { CommandPaletteSourceRegistryContext } from "./command-palette-source-registry-context.ts";
export { CommandPaletteSourceRegistryProvider } from "./command-palette-source-registry-provider.tsx";
export type { ComposerDraftSnapshot, ComposerDraftWrite } from "./composer-draft-store.ts";
export {
  clearComposerDraft,
  readComposerDraft,
  readComposerDraftSnapshot,
  replaceComposerDraft,
  setComposerDraft,
  useComposerDraft,
  useComposerDraftRevision,
} from "./composer-draft-store.ts";
export { requestComposerFocus, useComposerFocusRequest } from "./composer-focus-store.ts";
export { notePendingAttachments, takePendingAttachments } from "./composer-pending-attachments.ts";
export { configSubcategory } from "./config-catalog.ts";
export type { ConfigFocus } from "./config-focus-store.ts";
export { setConfigFocus, useConfigFocus } from "./config-focus-store.ts";
export { setConfigGroupFoldOpen, useConfigGroupFoldOpen, useConfigGroupOpen } from "./config-group-open-store.ts";
export type {
  CollectionGroupDefinition,
  ConfigGroupBase,
  ConfigGroupDefinition,
  ConfigGroupRegistry,
  ConfigSearchRow,
  ConfigSettingLeaf,
  ConfigSubcategory,
  SettingsViewerView,
  SettingTeach,
} from "./config-group-registry.ts";
export {
  CONFIG_ADVANCED_FOLD_NAME,
  configSettingControlId,
  configSettingLabel,
  isCollectionGroup,
  isPlaceholderGroup,
  isTeachNone,
  rendersOwnBody,
} from "./config-group-registry.ts";
export { formatConfigLink, parseConfigLink } from "./config-link.ts";
export {
  arriveAtConfigGroup,
  type ConfigTarget,
  type ConfigVisibleSetting,
  clearActiveConfigGroup,
  getActiveConfigGroup,
  openConfigTo,
  selectConfigGroup,
  selectConfigSub,
  setActiveConfigSub,
  subscribeConfigNav,
  useActiveConfigGroup,
  useActiveConfigSub,
  useConfigTarget,
  useVisibleConfigSettings,
} from "./config-nav-store.ts";
export type { ConfigRowAnnotation } from "./config-row-annotation.ts";
export { ConfigRowAnnotationProvider, useConfigRowAnnotation } from "./config-row-annotation.ts";
export type { ConfigModifiedMap } from "./config-search-store.ts";
export { setConfigSearchMatch, setConfigSearchQuery, useConfigSearchMatch, useConfigSearchQuery } from "./config-search-store.ts";
export { assertSettingsKeyPartition } from "./config-section-partition.ts";
// `ResolvedConfigSection` is deliberately absent: no importer outside `state/` reads it by name (#978).
export type { ConfigSectionContribution, ConfigSectionPartition, SettingsKeyClaim } from "./config-section-registry.ts";
export {
  configSectionNavParts,
  configSectionNavs,
  resolveConfigSectionAnchor,
  resolveConfigSectionAnchorPrefix,
  resolveConfigSections,
} from "./config-section-registry.ts";
// The bare context rides out beside the throwing hook for the SANCTIONED nullable read (`use(Context)`,
// create-registry-context.tsx's own carve-out) — `useConfigLeaf` stays inert without a provider.
export { configSectionRegistryContext, useConfigSectionRegistry, useConfigSections } from "./config-section-registry-context.ts";
export { ConfigSectionRegistryProvider } from "./config-section-registry-provider.tsx";
export {
  clearCollectionSelection,
  collectionMemberSelection,
  selectCollectionMember,
  selectCollectionMemberFromList,
  useCollectionSelection,
} from "./config-selection-store.ts";
export type { ConfigShelf } from "./config-shelves.ts";
export { CONFIG_SHELVES } from "./config-shelves.ts";
export { assertTeachHonesty } from "./config-teach.ts";
export type { ConnectionEditorFact } from "./connection-editor-request-store.ts";
export { clearConnectionEditorRequest, requestConnectionEditor, useRequestedConnectionEditor } from "./connection-editor-request-store.ts";
export {
  setCorpusCompareA,
  setCorpusCompareB,
  useCorpusCompareA,
  useCorpusCompareAName,
  useCorpusCompareB,
  useCorpusCompareBName,
} from "./corpus-compare-store.ts";
export { healCorpusModeFrom, useCorpusMode } from "./corpus-mode-store.ts";
export {
  readCorpusResultScroll,
  setCorpusResultScroll,
  setCorpusSearchQuery,
  setCorpusSearchRerank,
  setCorpusSearchTarget,
  useCorpusSearchQuery,
  useCorpusSearchRerank,
  useCorpusSearchTargetId,
} from "./corpus-search-store.ts";
export {
  clearCorpusSelection,
  corpusSectionSelection,
  revealCorpusOverview,
  selectCorpusArtifact,
  selectCorpusCharacter,
  setCorpusMode,
  useSelectedCorpusCharacterId,
  useSelectedCorpusDestination,
} from "./corpus-selection-store.ts";
export {} from "./create-drill-selection-store.ts";
export { createEntityDraftStore } from "./create-entity-draft-store.ts";
export type { KindedSelection } from "./create-kinded-selection-store.ts";
export {} from "./create-kinded-selection-store.ts";
// `IngestPhase`/`INGEST_PHASES` are a `databank.list` input homed in `@orb/contracts/databank`; never re-export them here.
export {
  clearDatabankPhaseFilter,
  setDatabankPhaseFilter,
  setDatabankSearchQuery,
  useDatabankPhaseFilter,
  useDatabankSearchQuery,
} from "./databank-filter-store.ts";
export { clearDocumentSelection, databankSectionSelection, selectDocumentFromList, useSelectedDocumentId } from "./databank-selection-store.ts";
export { setDenGreeting, startDenCare, stepDenCare, useDenCareMotion, useDenGreeting, useDenServedFood } from "./den-companion-store.ts";
export type { HatchRevealPhase } from "./den-hatch-reveal-store.ts";
export { beginHatch, hatchArrived, hatchPlayed, hatchRefused, useHatchArrivalPending, useHatchRevealPhase } from "./den-hatch-reveal-store.ts";
export { setDenSearchQuery, useDenSearchQuery } from "./den-search-store.ts";
export { rememberMultiHumanCapable, useMultiHumanCapableHint } from "./deployment-boot-hint.ts";
export { publishDrillBack, useDrillBack } from "./drill-back-store.ts";
// D166: room configuration belongs to committed server verbs, not a second local draft model.
export { activeDurableLocalUserId, bindDurableLocalToUser, durableLocalReadyFor } from "./durable-local.ts";
export type { EntityDraftStore } from "./entity-draft-store-shape.ts";
export { setExtensionsSearchQuery, useExtensionsSearchQuery } from "./extensions-search-store.ts";
export {
  GAME_MODE_KEPT_LINE,
  GAME_MODE_OFF_KICKER,
  GAME_MODE_OFF_LABEL,
  GAME_MODE_ON_LABEL,
  GAME_MODE_RESUME_LABEL,
  GAME_SETTINGS_TAB_ID,
  onGameModeStarted,
  onGameModeStopped,
  openGameSettings,
} from "./game-mode-transition.ts";
export type { DormantDoorway, HomeTileContribution, HomeTileRegion } from "./home-tile-contracts.ts";
export type { HomeTileId } from "./home-tile-ids.ts";
export {
  ALSO_OPEN_TILE_ID,
  CHAT_MASTHEAD_TILE_ID,
  CHAT_RECENTS_TILE_ID,
  CHAT_TEMP_CHAT_TILE_ID,
  DATABANK_DOCUMENTS_TILE_ID,
  HOME_TILE_IDS,
  QUICK_PICKS_TILE_ID,
  ROSTERS_TILE_ID,
} from "./home-tile-ids.ts";
export {
  readRememberedFootPaired,
  rememberHomeFootPaired,
  rememberHomeRegion,
  rememberHomeTileSettledHidden,
  useHomeTileSettledHidden,
  useRememberedHomeRegion,
} from "./home-tile-memory-store.ts";
export type { ImageSubject, ImagineSeed } from "./imagery-store.ts";
export {
  clearDetailSubject,
  clearEditSubject,
  clearImagineSeed,
  openImageDetail,
  openImageEdit,
  openImagine,
  useDetailSubject,
  useEditSubject,
  useImagineSeed,
} from "./imagery-store.ts";
export { setLabelNameFocus, useLabelNameFocus } from "./label-name-focus-store.ts";
export { clearLabelSelection, labelDeleted, selectLabel, selectLabelFromList, useSelectedLabelId } from "./label-selection-store.ts";
export { collapseListPanel, dockListPanel, registerListFlipCarry } from "./list-flip-carry.ts";
export {
  cancelEditingMessage,
  cancelEditingReasoning,
  setMessageEditDraft,
  setReasoningEditDraft,
  startEditingMessage,
  startEditingReasoning,
  useIsEditingMessage,
  useIsEditingReasoning,
  useMessageEditDraftText,
  useMessageEditReservedBlockSize,
  useMessageEditReservedInlineSize,
  useReasoningEditDraftText,
} from "./message-edit-draft.ts";
export {
  enterSelectionMode,
  exitSelectionMode,
  readSelectedMessageIds,
  toggleMessageSelected,
  useIsMessageSelected,
  useSelectedCount,
  useSelectionActive,
} from "./message-selection-store.ts";
export { MessageToolsRendererRegistryContext } from "./message-tools-renderer-registry-context.ts";
export { MessageToolsRendererRegistryProvider } from "./message-tools-renderer-registry-provider.tsx";
export type { ModalCommit, ModalDefinition } from "./modal-registry.ts";
export { useModalRegistry } from "./modal-registry-context.ts";
export { ModalRegistryProvider } from "./modal-registry-provider.tsx";
export type { ModalSlotId } from "./modal-slot-ids.ts";
export { MODAL_SLOT_IDS } from "./modal-slot-ids.ts";
export { onNewCharacterRequest, requestNewCharacter, takeNewCharacterRequest } from "./new-character-request-store.ts";
export type { PanelMode, PanelName } from "./panel-resolve.ts";
export { contextAutoOverlay, resolvePanelMode } from "./panel-resolve.ts";
export { takePersonaEditorFocus, usePersonaEditorFocusRequest } from "./persona-editor-focus-store.ts";
export { openPersonaEditor, selectPersonaEditor, usePersonaEditorId } from "./persona-editor-selection-store.ts";
export { clearPluginCommandArgs, openPluginCommandArgs, usePluginCommandArgsSubject } from "./plugin-command-args-store.ts";
export { clearPluginDialog, openPluginDialog, usePluginDialogSubject } from "./plugin-dialog-store.ts";
export type { PluginPageKey } from "./plugin-page-selection-store.ts";
export { pluginPageKey, pluginPageSectionSelection, selectPluginPageFromList, usePluginPageKey } from "./plugin-page-selection-store.ts";
export { installedPluginControlId, openBuddyProposals, openInstalledPlugin } from "./plugin-settings-navigation.ts";
export { setPresetEditorView, setPresetReadoutTarget, usePresetEditorView, usePresetReadoutTarget } from "./preset-editor-view-store.ts";
export type { PresetKnobTarget } from "./preset-knob-request-store.ts";
export { clearPresetKnobRequest, requestPresetKnob, useRequestedPresetKnob } from "./preset-knob-request-store.ts";
export { setPresetSearchQuery, usePresetSearchQuery } from "./preset-search-store.ts";
export {
  closePresetSectionDrill,
  drillPresetSection,
  retargetPresetSectionDrill,
  useDrilledPresetSectionId,
} from "./preset-section-drill-store.ts";
export {
  getSelectedPresetId,
  presetSectionSelection,
  selectPreset,
  selectPresetFromList,
  selectPresetSection,
  useSelectedPresetId,
  useSelectedPresetSectionId,
} from "./preset-selection-store.ts";
export { closePresetTemplateDrill, drillPresetTemplate, useDrilledPresetTemplateId } from "./preset-template-drill-store.ts";
export { selectPresetTemplate, useSelectedPresetTemplateId } from "./preset-template-selection-store.ts";
export { pushRecentModel, useRecentModels } from "./recent-models-store.ts";
export { requestRefineryLandingFocus, useRefineryLandingFocusRequest } from "./refinery-landing-focus-store.ts";
export { setRefinerySearchQuery, useRefinerySearchQuery } from "./refinery-search-store.ts";
export {
  refinerySectionSelection,
  selectRefinerySession,
  selectRefinerySessionFromList,
  useSelectedRefinerySessionId,
} from "./refinery-selection-store.ts";
export type { RefineryWorkbenchDoor } from "./refinery-view-store.ts";
export {
  clearRefineryWorkbenchDoor,
  requestRefineryWorkbenchDoor,
  setRefineryArmedRewrite,
  setRefineryViewedRun,
  useRefineryArmedRewriteId,
  useRefineryRequestedDoor,
  useRefineryViewedRunId,
} from "./refinery-view-store.ts";
export {
  clearRegexBulkSelection,
  exitRegexBulkMode,
  toggleRegexBulkMode,
  toggleRegexScriptSelected,
  useIsRegexScriptSelected,
  useRegexBulkActive,
  useRegexBulkSelectedIds,
} from "./regex-bulk-store.ts";
export { clearRegexRowRequest, requestRegexRow, useRequestedRegexRow } from "./regex-row-request-store.ts";
export { applyRpgRoundEvent, clearRpgRounds, useRpgRoundPending } from "./rpg-round-store.ts";
export { clearRpgStatusSheetRequest, requestRpgStatusSheet, useRequestedRpgStatusSheet } from "./rpg-status-sheet-request-store.ts";
export type { RuleCreation } from "./rule-creation-store.ts";
export {
  acknowledgeRuleCreation,
  assertRuleDraftOwner,
  beginRuleCreation,
  clearRuleRecoveryCheckpoint,
  forgetRuleCreation,
  pruneCompletedRuleCreations,
  readRuleCreation,
  ruleDraftOwnerCurrent,
  useRuleCreations,
} from "./rule-creation-store.ts";
export type { SectionId } from "./section-ids.ts";
export { resolveSectionPath, SECTION_IDS } from "./section-ids.ts";
export {
  LIST_OFF_SCREEN_HINT,
  useSectionBackTarget,
  useSectionContextMode,
  useSectionHasSelection,
  useSectionListIsScreen,
  useSectionListMode,
  useSectionListSearchPlaceholder,
} from "./section-list-projection.ts";
export type {
  MobileCuration,
  RailMark,
  RailStatus,
  SectionDefinition,
  SectionSelection,
} from "./section-registry.ts";
export { NO_SELECTION_TITLE, SECTION_GROUPS } from "./section-registry.ts";
export { useSectionRegistry } from "./section-registry-context.ts";
export { SectionRegistryProvider } from "./section-registry-provider.tsx";
export type { SaveLifecycleState } from "./settings-save-status-store.ts";
export {
  clearSectionSaveStatus,
  reportSectionSaveStatus,
  SAVE_LIFECYCLE_STATES,
  useAggregateSaveStatus,
  useBlockedSaveSections,
  useErroredSaveSections,
  useUnsavedSaveSections,
} from "./settings-save-status-store.ts";
export { clearShellContentFocus, requestShellContentFocus, usePendingShellContentFocus } from "./shell-content-focus-store.ts";
export { shellHeading, shellHeadingRef, shellLeadControl, shellLeadControlRef } from "./shell-heading-anchor.ts";
export {
  closeModal,
  getAvailableContextTabIds,
  getAvailableContextTabs,
  getContextTab,
  hideContextPanel,
  mobileViewportNow,
  openModal,
  type PublishedContextTab,
  publishContextTabs,
  revealContextPanel,
  revealContextPanelBesideContent,
  setActiveSection,
  setContextContentConstrained,
  setContextTab,
  setMobileViewport,
  setNarrowViewport,
  setOpenOverlayPanel,
  setPanelMode,
  subscribeShellState,
  useActiveSection,
  useContextTab,
  useMobileViewport,
  useOpenModal,
  useOpenOverlayPanel,
  usePanelOverride,
} from "./shell-store.ts";
export { SlashCommandRegistryContext } from "./slash-command-registry-context.ts";
export { SlashCommandRegistryProvider } from "./slash-command-registry-provider.tsx";
export { announceStatus, useStatusAnnouncement } from "./status-announcement-store.ts";
export { pushFiredSteer, useRecentSteers } from "./steer-recovery-store.ts";
export { forgetSurfaceBox, rememberSurfaceBox, useSurfaceBox, useSurfaceRows } from "./surface-box-store.ts";
export { setLabelFilter, setTagPruneConfirmOpen, setTagSortMode, useLabelFilter, useTagPruneConfirmOpen, useTagSortMode } from "./tag-library-store.ts";
export type { WordImportRequest } from "./word-lists-store.ts";
export {
  clearWordImportRequest,
  clearWordListRouteFilter,
  filterWordListToRoute,
  requestWordImport,
  useWordImportRequest,
  useWordListRouteFilter,
} from "./word-lists-store.ts";
export { clearWorldEntrySelection, selectWorldEntry, useSelectedWorldEntryId, worldEntrySelectionSeam } from "./world-entry-selection-store.ts";
