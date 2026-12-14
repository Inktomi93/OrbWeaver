import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { z } from "zod";
import { pluginSurfaceIdSchema } from "./surface-declaration.ts";

// @orb/contracts/plugin — the guest↔host wire vocabulary for the D46 code sandbox. The
// membrane a guest sees (`PluginHostV1` + opaque handles + supporting projections — host-v1.ts), the
// install-time manifest + capability axis (manifest.ts), the capability→function completeness map, and
// the two guest-observable membrane errors (errors.ts). The runtime lives in `infra/plugin-host`,
// the registry/lifecycle/grants in `domain/plugin`. This node imports nothing above
// contracts (the package cake) and is the ONE home for these shapes — the domain derives, never re-spells.

export type { InvocationChat, PluginBridge, PluginInvocationLiveness, PluginInvocationScope } from "./bridge.ts";
export type { PluginCommandView } from "./command-view.ts";
export { pluginCommandViewSchema } from "./command-view.ts";
export type { PluginHostRefusalCode, PluginLlmFailureKind } from "./errors.ts";
export {
  HostVersionError,
  PLUGIN_CAPABILITY_ERROR_NAME,
  PLUGIN_CHANNEL_FULL_CODE,
  PLUGIN_HOST_REFUSAL_CODES,
  PLUGIN_LLM_FAILURE_KINDS,
  PluginCapabilityError,
  PluginHostDeadlineError,
  PluginInstallerDisabledError,
  PluginPubsubDepthError,
  PluginSuggestedError,
  pluginCapabilityRefused,
} from "./errors.ts";
export type { PluginFrameCall, PluginFrameMintRequest, PluginFrameResult } from "./frame.ts";
export {
  PLUGIN_FRAME_ROUTE,
  pluginFrameAssetUrl,
  pluginFrameMintRequestSchema,
  pluginFrameMintResponseSchema,
  pluginFrameUrl,
} from "./frame.ts";
export type { PluginGrantTask } from "./grant-tasks.ts";
export { pluginGrantTasks } from "./grant-tasks.ts";
export type {
  HostFunctionRef,
  PluginCardDataMatch,
  PluginCharacterView,
  PluginHostV1,
  PluginLogLevel,
  PluginMessageView,
  PluginQuietOptions,
  PluginQuietSchema,
  PluginSearchHit,
  PluginWorldBookView,
  PluginWorldEntryUpsert,
  PluginWorldEntryView,
  UiProxyableHostFunction,
} from "./host-v1.ts";
export {
  HOST_FUNCTION_CAPABILITY,
  PLUGIN_CONTINUATION_WINDOW_MS,
  PLUGIN_KV_KEY_MAX_CHARS,
  PLUGIN_KV_MAX_KEYS,
  PLUGIN_KV_VALUE_MAX_BYTES,
  PLUGIN_LOG_CHARS_MAX,
  PLUGIN_LOG_LEVELS,
  PLUGIN_LOG_LINES_MAX,
  PLUGIN_READ_CONTENT_MAX_CHARS,
  UI_PROXYABLE_HOST_FUNCTIONS,
} from "./host-v1.ts";
export type { PluginOrigin, PluginStatus } from "./lifecycle.ts";
export { PLUGIN_ORIGINS, PLUGIN_STATUSES } from "./lifecycle.ts";
export type { PluginMacroAlias, PluginMacroDefs, PluginMacroNames } from "./macro-defs.ts";
export type { PluginMacroView } from "./macro-view.ts";
export { pluginMacroViewSchema } from "./macro-view.ts";
export type { PluginBuiltAgainst, PluginBundleHash, PluginCapability, PluginManifest, PluginSlug } from "./manifest.ts";
export {
  NET_HOSTS_MAX,
  PLUGIN_BUNDLE_ENTRY_MTIME,
  PLUGIN_BUNDLE_MAX_BYTES,
  PLUGIN_BUNDLE_ROUTE,
  PLUGIN_CAPABILITIES,
  PLUGIN_HOST_VERSIONS,
  PLUGIN_MAIN_ENTRY,
  PLUGIN_MANIFEST_ENTRY,
  PLUGIN_MANIFEST_ENTRY_MAX_BYTES,
  PLUGIN_PROVIDERS_MAX,
  PLUGIN_SCRIPT_ENTRY_MAX_BYTES,
  PLUGIN_UI_ASSET_ENTRY_RE,
  PLUGIN_UI_ASSET_MAX_BYTES,
  PLUGIN_UI_ASSETS_DIR,
  PLUGIN_UI_ASSETS_MAX_COUNT,
  PLUGIN_UI_ASSETS_TOTAL_MAX_BYTES,
  PLUGIN_UI_ENTRY,
  pluginBundleHashSchema,
  pluginManifestSchema,
  pluginNetHostSchema,
  pluginSlugSchema,
} from "./manifest.ts";
export type {
  ChatAuthority,
  ExecutePluginSuggestion,
  ListPluginRecipients,
  ListPluginUserHandles,
  PluginAssetReadOps,
  PluginChatReads,
  PluginDocumentReads,
  PluginNotificationDelivery,
  PluginNotificationPost,
  PluginQuickReplySurface,
  PluginWorldInfoReads,
  ReadPluginBundleBytes,
  ReadPublishedPluginBundle,
  ResolvePluginChatAuthority,
} from "./owner-reads.ts";
export type {
  PluginBudgetUse,
  PluginCommandRegistration,
  PluginDisplayTransformRegistration,
  PluginEventSubscription,
  PluginHandlerRef,
  PluginInstance,
  PluginInvokeArgs,
  PluginMacroRegistration,
  PluginOwnerBudgets,
  PluginPubsubSubscription,
  PluginRunLimits,
  PluginSurfaceRegistration,
  PluginToolRegistration,
  PluginTransformAnswer,
  PluginTransformRegistration,
  PluginTrialCall,
  PluginTrialOutcome,
  PluginTrialRegistrations,
} from "./registrations.ts";
export {
  PLUGIN_CASCADE_DEPTH_MAX,
  PLUGIN_TOOL_NAME_PREFIX,
  pluginToolWireName,
  pluginTransformAnswerSchema,
} from "./registrations.ts";
export type { PluginInstanceCreateData } from "./runtime-input.ts";
export type { SnippetResult } from "./snippet.ts";
export { snippetResultSchema } from "./snippet.ts";
export type { PluginSuggestedAct, PluginSuggestedActKind } from "./suggestion.ts";
export type { PluginSurfaceAnchor, PluginSurfaceDeclaration } from "./surface-declaration.ts";
export { PLUGIN_SURFACE_ANCHORS, PLUGIN_SURFACE_ID_RE, PLUGIN_SURFACES_MAX, pluginSurfaceIdSchema } from "./surface-declaration.ts";
export type {
  PluginBadgeNode,
  PluginBoundBoolean,
  PluginBoundGridTile,
  PluginBoundKeyValueRow,
  PluginBoundNumber,
  PluginBoundString,
  PluginButtonNode,
  PluginCommandArgSpec,
  PluginCommandArgs,
  PluginCommandArgValue,
  PluginCommandPlacementTarget,
  PluginCommandRegistrationMeta,
  PluginConfirmButtonNode,
  PluginFrameBody,
  PluginGridNode,
  PluginGridTile,
  PluginIconName,
  PluginIconNode,
  PluginImageNode,
  PluginKeyValueNode,
  PluginKeyValueRow,
  PluginListNode,
  PluginMarkdownNode,
  PluginMasterDetailNode,
  PluginMeterNode,
  PluginNodeKind,
  PluginNumberFieldNode,
  PluginPageHero,
  PluginPrimaryArbitration,
  PluginSearchBarNode,
  PluginSelectHostSource,
  PluginSelectNode,
  PluginSelectOption,
  PluginSliderNode,
  PluginStateBinding,
  PluginSurfaceNode,
  PluginSurfaceRegistrationMeta,
  PluginTabsNode,
  PluginTextFieldNode,
  PluginTextNode,
  PluginToast,
  PluginToastLevel,
  PluginToggleNode,
  PluginToolCardState,
  PluginUiOutcome,
} from "./ui.ts";
export {
  assertNever,
  IDENT_RE,
  LABEL_MAX,
  labelSchema,
  PLUGIN_ANCHOR_TIERS,
  PLUGIN_COMMAND_ARG_NAME_RE,
  PLUGIN_COMMAND_ARGS_DECLARED_MAX,
  PLUGIN_COMMAND_NAME_RE,
  PLUGIN_COMMAND_PLACEMENT_TARGETS,
  PLUGIN_FRAME_SURFACES_MAX,
  PLUGIN_GRID_TILES_MAX,
  PLUGIN_ROWS_MAX,
  PLUGIN_SPEC_MAX_DEPTH,
  PLUGIN_SURFACE_TIERS,
  PLUGIN_TABS_OPTIONS_MAX,
  PLUGIN_TEXT_MAX_CHARS,
  PLUGIN_TIER_REGISTRAR,
  PLUGIN_TILE_TAGS_MAX,
  PLUGIN_TOAST_LEVELS,
  PLUGIN_TOOL_NAME_RE,
  PLUGIN_UI_HOST_CALL_ARGS_MAX_BYTES,
  PLUGIN_UI_ROUTE,
  pluginBoundKeyValueRowSchema,
  pluginChildNodes,
  pluginCommandArgsSchema,
  pluginCommandRegistrationMetaSchema,
  pluginComposerDraftSchema,
  pluginFrameBodySchema,
  pluginSurfaceRegistrationMetaSchema,
  pluginSurfaceSpecSchema,
  pluginUiOutcomeSchema,
  readonlyArrayOutput,
} from "./ui.ts";
export type { PluginUiGuestEvent, PluginUiHostCallCode } from "./ui-host.ts";
export {
  PLUGIN_UI_HOST_CALL_CODES,
  PLUGIN_UI_HOST_CALL_FAILED,
} from "./ui-host.ts";
export type {
  DistributedPluginView,
  PluginBundleAssetView,
  PluginBundleReview,
  PluginDisplayTransformView,
  PluginFanoutResult,
  PluginFanoutSkip,
  PluginLogView,
  PluginProviderView,
  PluginReachWidening,
  PluginSurfaceState,
  PluginSurfaceView,
  PluginView,
} from "./view.ts";
export {
  distributedPluginViewSchema,
  PLUGIN_FANOUT_SKIP_REASONS,
  pluginBundleAssetViewSchema,
  pluginDisplayTransformViewSchema,
  pluginFanoutResultSchema,
  pluginLogViewSchema,
  pluginProviderViewSchema,
  pluginSurfaceStateSchema,
  pluginSurfaceViewSchema,
  pluginViewSchema,
  providerIdListSchema,
} from "./view.ts";

export const pluginIdInputSchema = z.strictObject({ pluginId: typeIdSchema(ID_PREFIX.plugin) });

/** The `plugin.getLog` page CEILING, enforced at the transport trust boundary (the `CHARACTER_LIST_MAX_LIMIT`
 *  precedent) — a plugin's execution log is a growing per-plugin catalog, so an over-bound ask is a
 *  BAD_REQUEST rather than an unbounded log fetch. */
export const PLUGIN_LOG_LIST_MAX_LIMIT = 500;

export const pluginLogInputSchema = z.strictObject({
  pluginId: typeIdSchema(ID_PREFIX.plugin),
  limit: z.int().positive().max(PLUGIN_LOG_LIST_MAX_LIMIT).optional(),
});

export const pluginSurfaceStateInputSchema = z.strictObject({
  pluginId: typeIdSchema(ID_PREFIX.plugin),
  surfaceId: pluginSurfaceIdSchema,
  chatId: typeIdSchema(ID_PREFIX.chat).optional(),
});
export { pluginWorldEntryUpsertSchema } from "./host-v1.ts";
export { PLUGIN_REFUSAL_CODE } from "./refusal-codes.ts";
export { PLUGIN_TOAST_COOLDOWN_SECONDS } from "./ui.ts";
export { pluginKvKeySchema, pluginKvValueSchema, pluginUiHostArgsSchemas } from "./ui-host.ts";
