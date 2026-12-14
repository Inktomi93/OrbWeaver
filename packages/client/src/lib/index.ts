// lib/ front door — the cross-cutting display/util seams. Dev-only modules never ride this barrel.

export { armLabel, ruleActsLine, triggerLabel } from "@orb/contracts/automation";
export { APPEARANCE_ATTRIBUTE_PREFIX, APPEARANCE_CHANNEL_ROWS } from "@orb/kit/appearance-manifest";
// `cn` is @orb/ui's, re-exported here for client callers (docs/law/UI-Architecture-and-Layout.md, lib/ entry).
export { cn } from "@orb/ui/lib";
export { ACCOUNT_HANDLE_FIELD_NAME, ACCOUNT_PASSWORD_FIELD_NAME } from "./account-field-names.ts";
export type { NoticeReader } from "./adjustment-notice.ts";
export { HOST_READER, partialDropOf, resolvedWarningText, sentClause, settingsAdjustedNotice } from "./adjustment-notice.ts";
export { AppFailureSurface } from "./app-failure-surface.tsx";
export { APP_READY_ATTR } from "./app-ready-attribute.ts";
export { APPEARANCE_OWNER_KEYS, appearanceDependenciesSet, clearAppearanceChannel, writeAppearanceChannel } from "./appearance-carrier-manifest.ts";
export {
  AVATAR_CONTROL_NAME,
  AVATAR_DROP_A_FILE,
  AVATAR_NOT_A_PICTURE,
  AVATAR_ONE_AT_A_TIME,
  AVATAR_REPLACE_HINT,
  AVATAR_UPLOADING_NAME,
  AVATAR_WRITE_REFUSED,
  avatarUploadFailedLine,
} from "./avatar-upload-copy.ts";
export { mergeImportWindows } from "./backfill.ts";
export type { BackgroundJob } from "./background-jobs.ts";
export { BACKGROUND_JOB_LOGS } from "./background-jobs.ts";
export { sentAsRefusalText } from "./body-key-owner-names.ts";
export { setBootReadPending } from "./boot-reads.ts";
export {
  BUDDY_CARD_APPLY,
  BUDDY_CARD_INSTANCE_NOTE,
  BUDDY_CARD_KEY_NOTE,
  BUDDY_CARD_KIND_LABEL,
  BUDDY_CARD_REJECT,
  BUDDY_CARD_RULE_NOTE,
  BUDDY_CARD_SAYS_LABEL,
  BUDDY_CARD_VALUE_WORD,
  buddyCardApplyName,
  buddyCardEndpointLine,
  buddyCardRejectName,
  buddyCardSpendLine,
  buddyCardToolLine,
} from "./buddy-card-names.ts";
export { BUDDY_FILE_CHANGE_LABEL } from "./buddy-names.ts";
export { BUG_REPORT_NAME } from "./bug-report-name.ts";
export type { BugReportServerFacts, PublicBrowserFacts, PublicBugReport } from "./bug-report-public.ts";
export { buildPublicBugReport, publicBugReportIssueUrl } from "./bug-report-public.ts";
export { busDupCheck, busInvalidate, busSubscribe, busUnsubscribe } from "./bus-devlog.ts";
export { cacheTokensLabel } from "./cache-tokens-label.ts";
export { cardBooksNotLinkedNote, cardImportFailedDetail, cardImportPartialLine, cardImportRefusalLine } from "./card-import-copy.ts";
export type { ScreenTitle } from "./census-title.ts";
export { censusSuffix, censusTitle } from "./census-title.ts";
export { CARD_COLLECTION_LABELS, CHARACTER_FACET_LABELS, CHARACTER_PROMPT_SLOT_LABELS, MEMBER_CARD_SECTION_LABELS } from "./character-facet-labels.ts";
export { characterRowQualifier } from "./character-row-qualifier.ts";
export { CHAT_CONTINUE_REPLY_NAME } from "./chat-continue-names.ts";
export {
  BLANK_CHAT_NAME,
  CHARACTER_NEW_CHAT_NAME,
  NEW_CHAT_DIALOG_TITLE,
  NO_CHAT_SELECTED_TITLE,
  START_NEW_CHAT_NAME,
  START_TEMP_CHAT_NAME,
  TEMPORARY_CHAT_BADGE,
} from "./chat-launch-names.ts";
export {
  CHAT_NAME_FIELD_NAME,
  CHAT_TITLE_FIELD_NAME,
  chatTitleButtonName,
  chatTitleWhole,
  RENAME_CHAT_NAME,
  renameChatButtonName,
} from "./chat-rename-names.ts";
export { authoredChatName, chatRoomTitle, deriveChatTitle } from "./chat-title.ts";
export { catalogTeachingGaps } from "./check.ts";
export { buildClientErrorPayload } from "./client-error-report.ts";
export type {
  CollectionContribution,
  CollectionCount,
  CollectionInsight,
  CollectionListView,
  CollectionMemberId,
  CollectionMemberView,
  DrillBack,
} from "./collection-contracts.ts";
export { COLLECTION_LARGE_GROUP } from "./collection-contracts.ts";
export {
  AXIS_REFUSAL_WORDS,
  AXIS_TRAIT_WORDS,
  axisCarriedLine,
  COMPOSE_AXIS_LABELS,
  CONFLICT_ROW_WORDS,
  unsentSamplersLine,
} from "./compose-axis-words.ts";
export type { ConfigQueryToken, ParsedConfigQuery } from "./config-search-tokens.ts";
export {
  applyConfigToken,
  CONFIG_PLUGIN_TOKEN,
  CONFIG_QUERY_TOKENS,
  findHighlightRanges,
  parseConfigQuery,
  partialConfigToken,
  partialValueToken,
} from "./config-search-tokens.ts";
export type { ConnectionFieldRefusal, ConnectionRefusalTarget } from "./connection-refusal.ts";
export {
  clearedFieldLine,
  connectionBindingRefusalOf,
  connectionEditorRefusalLine,
  connectionFieldRefusalOf,
  connectionUpdateToast,
  editorPlacesRefusal,
  refusesGuessedWindow,
  SET_CONTEXT_WINDOW_NAME,
} from "./connection-refusal.ts";
export type { RoleConnectionFacts, RoleRequirementVerdict, RoleRow } from "./connection-roles.ts";
export {
  ADD_CONNECTION_DOOR,
  ALLOW_BACKGROUND_SETTING,
  allowBackgroundSwitchName,
  backgroundRepairs,
  bindRefusal,
  CHAT_ROLE_DOOR,
  CONNECTION_ROLE_LABELS,
  CONNECTIONS_LIST_ADDRESS,
  connectionHost,
  connectionSummary,
  MEMORY_COST_SENTENCE,
  MODEL_ROLES_DOOR,
  openConnectionName,
  RERANK_ROLE_DOOR,
  ROLE_ROWS_ORDERED,
  ROLE_STATUS_LABELS,
  roleReadout,
  roleRequirementVerdicts,
  roleStatus,
  SMART_POLICY_COST_SENTENCE,
  UTILITY_ROLE_DOOR,
  utilityReadsImages,
} from "./connection-roles.ts";
export { CONSOLE_STYLES } from "./console-styles.ts";
export { MAX_CONTEXT_NAME, REPORTED_CONTEXT_FILL_LABEL, TOKEN_COUNT_WORDS, UNMEASURED_CAUSE_WORDS } from "./context-names.ts";
export {
  CONTEXT_SHEET_BACK_NAME,
  contentRegionName,
  contextPaneLabel,
  contextTabsMenuName,
  DETAILS_PANEL_NOUN,
  LIST_PANEL_NOUN,
  listPaneLabel,
  PANEL_CLOSE_FALLBACK_NAME,
  POPUP_LAYER_NAME,
  panelCloseName,
  panelEdgeName,
  screenListDoorName,
  screenOverviewDoorName,
  sectionBackName,
} from "./context-pane-names.ts";
export { contextToggleLabel } from "./context-toggle-label.ts";
export type {
  ChatControl,
  ChatControlAction,
  ChatControlKind,
  ChatControlMode,
  ChatControlSource,
  ChatControlSourceMountProps,
  ChatMessageSurfaceState,
  ChatRoomSurfaceState,
  ChatSettingsSectionContribution,
  ChatSettingsSectionState,
  ChatSurfaceAnchor,
  ChatSurfaceContribution,
  CommandPaletteSource,
  MessageToolsRenderer,
  PaletteCommandRow,
  SlashArgCompleter,
  SlashArgOffer,
  SlashCommandContext,
  SlashCommandContribution,
  SlashCommandGroup,
  SlashCommandMountProps,
  SlashCommandRunner,
  SlashCommandUnavailableFor,
  ToolRenderer,
} from "./contribution-contracts.ts";
export {
  CHAT_CONTROL_KINDS,
  SLASH_COMMAND_GROUP_LABELS,
  SLASH_COMMAND_GROUPS,
} from "./contribution-contracts.ts";
export { copyHeldText, copyWithNotice } from "./copy-with-notice.ts";
export type { CorpusDestination, CorpusMomentDestination } from "./corpus-destination.ts";
export { corpusDestinationIdentity } from "./corpus-destination.ts";
export type { CorpusMode, CorpusModeContribution } from "./corpus-modes.ts";
export { CORPUS_MODE_LABELS, CORPUS_MODES, CORPUS_WHOLE_LABEL, isCorpusMode } from "./corpus-modes.ts";
export { createRegistryContext } from "./create-registry-context.tsx";
export { surfaceDeferredFailure } from "./deferred-failure.ts";
export { viewerGalleryCharacter } from "./detail.ts";
export { IS_DEV } from "./dev-flag.ts";
export type { DialogSubmit } from "./dialog-submit.ts";
export { DIALOG_PENDING_VERBS, DIALOG_VERBS } from "./dialog-verbs.ts";
export { displayStopWhat } from "./display-pass-copy.ts";
export type { RegexPreviewEntry, RegexPreviewOutcome, RegexPreviewRequest } from "./display-pass-protocol.ts";
export type { StoppedDisplayScript } from "./display-script-stops.ts";
export { bindStopNoticeDoor, isStopRowShown, noteServerStoppedScript, showStopRow } from "./display-script-stops.ts";
export { displayHoldsStreamedMarkup } from "./display-styled.ts";
export { downloadJson, downloadTextFile, downloadUrl } from "./download-json.ts";
export type { EditSession } from "./edit-session.ts";
export { resolveCommit } from "./edit-session.ts";
export {
  droppedEditsNotice,
  EMBED_REFUSAL_SLOTS,
  EMBED_REFUSAL_TOAST_TITLE,
  embedderCheckingText,
  embedderRebuildState,
  embedRefusalOf,
  embedRefusalRowText,
  embedRefusalText,
  embedWindowNotice,
  REBUILD_JOBS_LABEL,
  REBUILD_STATUS_COPY,
  REINDEX_CONFIRM_COPY,
  refusedEditText,
  reindexConfirmDescription,
  reindexDroppedNotice,
  reindexNeedsConfirm,
  reindexWaitingText,
  roleMoveName,
  SEARCH_PAUSED_COPY,
  VECTOR_ROLES,
} from "./embedder-rebuild.ts";
export type { FeatureKeys, QuirkLeaf } from "./endpoint-feature-leaves.ts";
export {
  ANTISLOP_NAME,
  ENDPOINT_FEATURE_LEAVES_BY_FIELD,
  FACT_GROUP_LABELS,
  OWN_SERVER_OPTIONS_LABEL,
  PHRASE_BAN_NAME,
  PRICE_TIER_THRESHOLD_KEYS,
  quirkGroupOf,
  SAMPLER_ENVELOPE_NAME,
} from "./endpoint-feature-leaves.ts";
export { AppErrorBoundary } from "./error-boundary.tsx";
export { ESTIMATE_MARK, estimateLabel, markEstimate } from "./estimate-mark.ts";
export { numberEdit } from "./fact-bounds.ts";
export { grouped, tokens } from "./fact-format.ts";
export type { BooleanLabels, DeclaredKeys, FactChoice, FactGroup, FactLeaf, FactRow, FactSibling, RouteDeclared } from "./fact-types.ts";
export { FACT_GROUPS, factGroupId, factRowId } from "./fact-types.ts";
export { filteredCensus } from "./filtered-census.ts";
export { fireOutcomeView } from "./fire-outcome-copy.ts";
export { MESSAGE_TOOLS_LABEL, SIDECAR_PANELS_LABEL, SIDECAR_PANELS_NOUN } from "./flank-names.ts";
export { publishFlankHost, publishInlineFlankFit, setFlankSheetOpen, useFlankHost, useFlankSheetOpen, useInlineFlankFits } from "./flank-placement.ts";
export { holdFlipInPhase } from "./flip-phase.ts";
export { logFrameDegrades, logFrameFault } from "./frame-fault-log.ts";
export { isConfigGroupId } from "./group-ids.ts";
export { CHARACTER_TRUST_BLOCK_LABEL, DEFAULT_HTML_STEP_SETTING_LABEL, HTML_TRUST_STEP_LABELS, LOAD_INTERNET_MEDIA_LABEL } from "./html-trust-labels.ts";
export {
  IMAGE_MODE_LABELS,
  IMAGE_NEGATIVE_PROMPT_FIELD_NAME,
  IMAGE_NEGATIVE_PROMPT_NOUN,
  IMAGE_SIZE_FIELD_NAME,
  IMAGE_SIZE_LABELS,
  IMAGE_SIZE_MODE_DEFAULT,
} from "./image-size-copy.ts";
export { treeUploadFixedFramingBytes, treeUploadPartFramingBytes } from "./import.ts";
export {
  cardInLibraryNotice,
  cardsInLibraryNotice,
  chatInLibraryNotice,
  chatsInLibraryNotice,
  IN_LIBRARY_DETAIL,
  importedOfLead,
  inLibraryClause,
  WORLD_INFO_DUPLICATE_BOOK_NOTICE,
} from "./in-library-copy.ts";
export type { ControlOverflowNoun, SendRefusalCause, SendRefusalKey } from "./injection-copy.ts";
export {
  ADD_CONNECTION_PATH,
  ASSISTANT_PREFILL_WARNING,
  CHOICE_NEEDS_LIVE_CHAT,
  CHOICE_WAIT_FOR_TURN,
  CONTROL_ACTION_RUNNING,
  CONTROL_CHIPS_COLLAPSE,
  CONTROL_MODE_CONSEQUENCE,
  CONTROL_MODE_WORD,
  controlOverflowNotice,
  controlStripNotice,
  GENERATION_FAILED_DETAIL,
  IMAGE_GEN_NEEDS_TEXT,
  IMAGE_GEN_SPENDS_NOW,
  IMAGINE_DOOR_HELPER,
  IMPERSONATE_FAILED_LEAD,
  IMPERSONATE_IN_FLIGHT,
  IMPERSONATE_STOP_LABEL,
  IMPERSONATE_WAIT_FOR_TURN,
  MODEL_ROLES_OPEN_NAME,
  MODEL_ROLES_PATH,
  MODEL_ROLES_PATH_TEXT,
  NEEDS_CONTINUATION,
  OFFER_CHOICES_ONE_SHOT,
  REGENERATE_PLAIN_HELPER,
  RESPONSE_SPEAKER_CUE,
  ROOM_PICTURES_NOTE,
  ROOM_READ_FAILED_CAUSE,
  STEER_CUE_CONTINUE,
  STEER_CUE_IMPERSONATE,
  STEER_CUE_RESPONSE,
  STEER_CUE_SWIPE,
  SWIPE_NEEDS_REPLY,
  sendUnavailableReason,
} from "./injection-copy.ts";
export { AUTHORS_NOTE_EDGE_LABELS, INJECTIONS_LABEL, sentInjectionLabel } from "./injections-label.ts";
export { DEAD_INVITE_SENTENCE, inviteRoomSentence } from "./invite-copy.ts";
export {
  ITEM_ATTACH_SETTING,
  ITEM_ENABLED_SETTING,
  itemSwitchName,
  PROMPT_CACHE_AUTOMATIC_SETTING,
  PROMPT_CACHE_DISABLE_IMPLICIT_SETTING,
  PROMPT_CACHE_REQUEST_SETTING,
  PROMPT_CACHE_SYSTEM_SETTING,
} from "./item-switch-names.ts";
export { KEEP_MINE_NAME } from "./keep-mine-name.ts";
export { BAND_NEW_LABEL } from "./list-band-names.ts";
export type { ListPaneHeaderProps, ListPaneHeaderView } from "./list-pane-header-view.ts";
export { LIST_PANE_TITLE_ID } from "./list-pane-title-id.ts";
export { logprobLine } from "./logprob-lines.ts";
export {
  MACRO_DIAGNOSTIC_SLOT,
  MACRO_SEVERITY_WORDS,
  macroDiagnosticLabel,
  macroDiagnosticLine,
} from "./macro-diagnostic-names.ts";
export type { DisplayRowCall, MessageRenderContext } from "./message-render.ts";
export { MESSAGE_ROLE_ITEMS, MESSAGE_ROLE_LABELS } from "./message-role-labels.ts";
export { catalogRefreshSentence, missingKindsNotice } from "./model-list-copy.ts";
export type { NonEmptyLabel } from "./non-empty-label.ts";
export type { Notify, NotifyAction, NotifyNotice } from "./notify.ts";
export { bindNotify, leaseNotify, notify } from "./notify.ts";
export { createOpenRequestChannel, useOpenRequests } from "./open-request-channel.ts";
export { OS_PREFERENCE_LABELS } from "./os-preference-labels.ts";
export type { OverflowMenuForm, OverflowMenuItem } from "./overflow-menu-form.ts";
export { BAND_OVERFLOW_LABEL, TRAIL_OVERFLOW_LABEL } from "./overflow-names.ts";
export { perfMark, perfMeasure } from "./perf-marks.ts";
export { personaRowQualifiers } from "./persona-row-qualifiers.ts";
export { pluginCommandAuditAttributes, pluginMenuAuditAttributes, pluginSurfaceAuditAttributes } from "./plugin-ui-audit-attributes.ts";
// The Tier-C plugin guest's main-thread ↔ worker wire — a contract between two
// EXECUTION CONTEXTS, which is why it is a client-wide lib shape rather than a feature-private one.
export type {
  UiGuestInbound,
  UiGuestOutbound,
  UiGuestReadyMessage,
  UiGuestSettledMessage,
  UiGuestUnavailableMessage,
} from "./plugin-ui-guest-protocol.ts";
export { UI_GUEST_BOOT_WALL_MS, UI_GUEST_BUDGETS, UI_GUEST_WALL_MS } from "./plugin-ui-guest-protocol.ts";
export type { CatalogMacro, MacroCatalog, MacroPlane } from "./prompt-macros.ts";
export {
  BUILTIN_MACRO_SUGGESTIONS,
  MACRO_CATEGORY_WORDS,
  macroCatalog,
  macroSourceLabel,
  macroTextDiagnostics,
  pluginMacroPlanes,
  presetNamesPlane,
  ruleMacroSuggestions,
} from "./prompt-macros.ts";
export { proseFooterState } from "./prose.ts";
export { PROSE_COUNTER_AT, proseOverBy } from "./prose-slot.ts";
export {
  CHAT_API_LABELS,
  declaredRouteLabel,
  PROVIDER_AUTH_LABELS,
  PROVIDER_CATALOG_LABELS,
  PROVIDER_DIALECT_LABELS,
  PROVIDER_TASK_LABELS,
  PROVIDER_WIRE_LABELS,
  samplerKnobWords,
} from "./provider-labels.ts";
export { DATABANK_SECTION_LABEL, PRIMARY_NAV_NAME, YOU_TAB_LABEL } from "./rail-names.ts";
export {
  REGEX_PASS_GLYPHS,
  REGEX_PASS_LABELS,
  REGEX_TARGET_GLYPHS,
  REGEX_TARGET_ITEMS,
  REGEX_TARGET_LABELS,
  regexPassesRead,
  regexPassStages,
  regexRowScent,
  regexRunsNowhere,
  regexScriptScent,
  regexScriptTitle,
  regexStepLabel,
  regexTargetStages,
  regexUnreadTargetName,
  regexUnreadTargets,
} from "./regex-script-labels.ts";
export type { ContributorRegistry, Registry } from "./registry.ts";
export { createContributorRegistry, createRegistry } from "./registry.ts";
export type {
  CharacterChatsProjectionView,
  CharacterContextState,
  ChatContextTabId,
  CommittedChatContext,
  ConfigContextState,
  ConfigRosterEntry,
  ConfigTeachDoor,
  ConfigTeacherTabId,
  ConfigTeachValue,
  ConfigTeachView,
  ContextDefinition,
  ContextRegionDef,
  ContextRegionView,
  ContextTabDef,
  CorpusContextState,
  RefineryContextState,
  ResolvedContextTab,
  ResolvedContextTabs,
} from "./registry-contracts.ts";
export { CHAT_PLUGINS_TAB_LABEL, CONFIG_TEACHER_TAB_IDS, defineContextRegion, defineContextTabs, GAME_STRIP_LABEL } from "./registry-contracts.ts";
export { RenderProfiler } from "./render-profiler.tsx";
export type {
  FrameTrustFacts,
  HeldCards,
  HeldKind,
  PlainContentNeeds,
  PlainRemedy,
  PlainSubject,
  RowRenderPolicy,
  TrustCause,
  TrustHold,
} from "./render-trust.ts";
export {
  actionHold,
  buildParticipantsById,
  DEPLOYMENT_FLOOR,
  HELD_CARDS_REASON,
  mergeTrustHolds,
  resolveFramedHolds,
  resolvePlainHolds,
  resolveRowRenderPolicy,
} from "./render-trust.ts";
export { isFinalRefusal, readTextWithin, refusalOfAnswer, refusalOr, refuseOversizeFiles, requestRefusalOf } from "./request-refused.ts";
export { dataThemeOf, isSeedThemeName, resolveThemeScopeTokens, type SeedThemeName } from "./resolve-theme-scope-tokens.ts";
export { RETRY_NAME } from "./retry-names.ts";
export { REVOKED_KEY_COPY } from "./revoked-key-copy.ts";
export { ESTIMATED_ROW_PX } from "./row-estimates.ts";
export { deleteConfirmTitle, ROW_DELETE_NAME, ROW_DUPLICATE_NAME, ROW_EXPORT_NAME, ROW_RENAME_NAME, rowStarToggleName } from "./row-menu-names.ts";
export {
  chatWithActionName,
  collidingNameQualifiers,
  duplicateActionName,
  groupOrdinalQualifiers,
  positionQualifier,
  ROW_MORE_LEAD,
  renameActionName,
  rowActionSubject,
  rowActionsName,
  rowQualifiers,
  viewImageActionName,
} from "./row-qualifiers.ts";
export { TRPC_BATCH_MAX_URL_LENGTH } from "./rpc.ts";
export { ruleGloss } from "./rule-labels.ts";
export { RPG_RULESET_LABEL } from "./ruleset.ts";
export type { SafeErrorRingRead } from "./safe-error-ring.ts";
export { installSafeErrorRing, safeErrorRing } from "./safe-error-ring.ts";
export { CLEAR_FILTER_NAME, CLEAR_SEARCH_NAME, NO_MATCHES_TITLE } from "./search-empty-names.ts";
export { onSessionMessage, postSessionMessage, runSessionRecoverySingleFlight } from "./session-channel.ts";
export type { SessionDocumentHost } from "./session-document-host.ts";
export { bindSessionDocumentHost, leaseSessionDocumentHost, sessionDocument } from "./session-document-host.ts";
export { settingGloss } from "./setting-gloss.ts";
export { DEFAULT_APPEARANCE_SETTINGS, SETTINGS_OVERRIDE_MAP_ENTRIES } from "./settings.ts";
export { settingsPatchAt, settingsValueAtPath, settingsValueDiffers } from "./settings-path.ts";
export type { StampClock } from "./stamp-copy.ts";
export {
  createdStamp,
  editedStamp,
  LAST_ACTIVE_STAMP_LEAD,
  LAST_SEEN_STAMP_LEAD,
  leadStamp,
  REQUESTED_STAMP_LEAD,
  REVOKED_STAMP_LEAD,
  savedLifeStamp,
  savedStamp,
  stampWhen,
  UPDATED_STAMP_LEAD,
  wasEditedAfterCreate,
} from "./stamp-copy.ts";
export { isStorageRefusal } from "./storage-refusal.ts";
export type { UnreadableConfigCopy } from "./stored-config-unreadable-copy.ts";
export { PRESET_UNREADABLE_COPY, PRESET_UNREADABLE_ROW_MARKER, SETTINGS_UNREADABLE_COPY, unreadableConfigCause } from "./stored-config-unreadable-copy.ts";
export type { ActiveTagFilterState, TagFilterEntry, TagFilterState } from "./tag-filter-state.ts";
export { cycleTagFilterEntries, tagFilterStateOf } from "./tag-filter-state.ts";
export {
  LABELS_BLURB,
  LABELS_EMPTY,
  LABELS_NONE,
  NEW_LABEL_NAME,
  pruneConfirmLabel,
  tagRowScent,
  tagSortItems,
  tagTargetTitle,
  tagUsageLabel,
  USAGE_KIND_TITLES,
  unusedTagsLabel,
  usageBreakdown,
} from "./tag-model.ts";
export type { TagSortMode } from "./tag-sort.ts";
export { DEFAULT_TAG_SORT_MODE, sortTagsBy, TAG_SORT_MODES } from "./tag-sort.ts";
export { talkativenessAccessibleName, talkativenessControlName, talkativenessPercent, talkativenessReadout } from "./talkativeness.ts";
export { testId } from "./test-ids.ts";
export { recordInputBorderFallback } from "./theme-fallback-ring.ts";
export type { ThemeColorFields } from "./theme-override-form.ts";
export { assignThemeColorFields } from "./theme-override-form.ts";
export { THEME_RADIUS_LABELS } from "./theme-radius-labels.ts";
export { timeLib, viewerTimeZone } from "./time.ts";
export { createToastNotify } from "./toast-notify.ts";
export { formatTrpcOp } from "./trpc-devlog.ts";
export {
  rethrowUnlessTrpcFailure,
  trpcErrorCode,
  trpcErrorDetailNumber,
  trpcErrorDetailString,
  trpcErrorMessage,
  trpcErrorReason,
} from "./trpc-error-reason.ts";
export { isSilencedTurnAbort, turnAbortNotice, turnMutationToast, turnRoomStateCopy } from "./turn-abort-notice.ts";
export { SEND_CHECK_FAILED_COPY } from "./turn-refusal-copy.ts";
export { oversizeUploadMessage } from "./upload-cap-check.ts";
export { attachmentRefusalSentence, uploadRefusalClause } from "./upload-refusal-copy.ts";
export { withoutUrlSearchParam } from "./url-search.ts";
export { SEARCH_DEBOUNCE_MS, useDebouncedValue } from "./use-debounced-value.ts";
export { useElapsedSeconds } from "./use-elapsed-seconds.ts";
export { holdArrivalWhilePending, landFocus, useFocusListArrival, useFocusOnMount, useFocusOnSwap } from "./use-focus-on-mount.ts";
export { useRouterUrlReplace } from "./use-router-url-replace.ts";
export { joinViewTransition, motionIsReduced, runAfterViewTransition } from "./view-transition.ts";
export { WORD_EXTRAS_MAX } from "./word-lists.ts";
export { WORD_LISTS_GROUP_ID } from "./word-lists-group-id.ts";
export {
  antislopSlopLine,
  WORD_ADD_FIELD_HINT,
  WORD_ADD_FIELD_NAME,
  WORD_ADD_NAME,
  WORD_CLEAR_FILTER_NAME,
  WORD_CLEAR_SEARCH_NAME,
  WORD_EFFECT_NAME,
  WORD_EFFECT_VALUE_NAME,
  WORD_EMPTY_LIST_TEXT,
  WORD_IMPORT_CHANGE_FORMAT_NAME,
  WORD_IMPORT_EXISTING_LIST_NAME,
  WORD_IMPORT_FORMAT_LEGEND,
  WORD_IMPORT_HOW_NAME,
  WORD_IMPORT_INTO_LEGEND,
  WORD_IMPORT_MERGE_NAME,
  WORD_IMPORT_NEW_LIST_NAME,
  WORD_IMPORT_REPLACE_NAME,
  WORD_IMPORT_REPLACE_SUBMIT_NAME,
  WORD_IMPORT_SUBMIT_NAME,
  WORD_IMPORT_TARGET_NAME,
  WORD_IMPORT_TITLE,
  WORD_LIST_DELETE_DESCRIPTION,
  WORD_LIST_DESCRIPTION_FIELD_NAME,
  WORD_LIST_DESCRIPTION_PLACEHOLDER,
  WORD_LIST_IMPORT_NAME,
  WORD_LIST_NAME_FIELD_NAME,
  WORD_LIST_NEW_NAME,
  WORD_LIST_RENAME_NAME,
  WORD_LISTS_EMPTY_TEXT,
  WORD_LISTS_GROUP_DESCRIPTION,
  WORD_LISTS_GROUP_LABEL,
  WORD_MOVE_NEW_LIST_NAME,
  WORD_MOVE_TO_NAME,
  WORD_NAME_RULE,
  WORD_NEW_LIST_SUBMIT_NAME,
  WORD_NEW_LIST_TITLE,
  WORD_NO_CHAT_CONNECTION,
  WORD_NO_ROUTE_MATCH,
  WORD_PHRASES_NAME,
  WORD_REMOVE_NAME,
  WORD_RENAME_PRESETS_NAME,
  WORD_RENAME_TITLE,
  WORD_SEARCH_NAME,
  WORD_SELECT_NAME,
  WORD_SELECT_NONE_NAME,
  WORD_SHOW_ROUTE_NAME,
  WORD_SOURCE_KICKER,
  WORD_SOURCE_URL_FIELD_NAME,
  WORD_STATUS_GLOSS,
  WORD_STATUS_PENDING_KICKER,
  WORD_UNDO_NAME,
  WORD_USED_BY_EMPTY,
  WORDS_ATTACH_EMPTY,
  WORDS_ATTACH_HINT,
  WORDS_ATTACH_NAME,
  WORDS_EXTRA_EDIT_TITLE,
  WORDS_EXTRA_PHRASE_NAME,
  WORDS_EXTRA_SAVE_NAME,
  WORDS_EXTRAS_ADD_NAME,
  WORDS_EXTRAS_EMPTY,
  WORDS_EXTRAS_HEADING,
  WORDS_EXTRAS_HELPER,
  WORDS_METERED_NOTE,
  WORDS_MISSING_NOTE,
  WORDS_MOVE_TO_LIST_NAME,
  WORDS_OPEN_LIBRARY_NAME,
  WORDS_SECTION_KICKER,
  WORDS_SLOP_ANTISLOP_HINT,
  WORDS_SLOP_HINT,
  WORDS_SLOP_MISSING_BODY,
  WORDS_SLOP_NAME,
  WORDS_SLOP_NONE,
  wordLicenceLine,
  wordSourceLine,
  wordsListCreateName,
  wordsSlopMissingTitle,
} from "./word-lists-names.ts";
export { isRiskyEffect, riskyEntriesOf, wordRiskHeading, wordRiskLine, wordRiskOf } from "./word-risk.ts";
export type { WordScaleStep } from "./word-vocabulary.ts";
export {
  isNativeCut,
  NATIVE_CUT_TOOLS_LINE,
  PRESET_USES_JOIN,
  phraseCount,
  presetUseText,
  WORD_ROUTE_WORDS,
  WORD_SCALE_MARKS,
  WORD_SCALE_WORDS,
  wordEffectText,
  wordScaleStep,
  wordStatusLine,
  wordUnusedLine,
} from "./word-vocabulary.ts";
export { worldBookFieldsLeftOutLine } from "./world-book-import-copy.ts";
